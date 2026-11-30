// Reproducible two-connection races against the synthetic database named below.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {spawn,spawnSync} from "node:child_process";
import {once} from "node:events";
import {createInterface} from "node:readline";

const pg=process.env.FINANCE_PSQL||"psql";
const releaseCandidate=process.argv.includes("--rc");
const args=["-X","-Atq","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p","55482","-U","postgres","-d",
  releaseCandidate?"crisdal_finance_rc_qa":"crisdal_finance_21_final_qa"];
const actor=randomUUID(),auth=randomUUID(),request=randomUUID(),audit="f".repeat(64);
function query(input){
  const run=spawnSync(pg,args,{encoding:"utf8",input,windowsHide:true});
  if(run.status!==0)throw new Error(run.stderr||String(run.error));
  return run.stdout.trim();
}
async function hold(statement,callback){
  const child=spawn(pg,args,{windowsHide:true,stdio:["pipe","pipe","inherit"]});
  const done=once(child,"exit");
  const lines=createInterface({input:child.stdout});
  let timer;
  try{
    const held=Promise.race([
      new Promise(resolve=>lines.on("line",value=>{if(value==="QA_TRANSACTION_HELD")resolve();})),
      done.then(()=>{throw new Error("The PostgreSQL writer exited before the fixture acquired its lock");}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error("Timed out waiting for PostgreSQL writer")),12000);}),
    ]);
    child.stdin.write("begin;\n"+statement+"\nselect 'QA_TRANSACTION_HELD';\n");
    await held;
    callback();
    child.stdin.end("commit;\n");
    const [code]=await done;
    assert.equal(code,0);
  }finally{
    clearTimeout(timer);
    lines.close();
    if(child.exitCode===null)child.kill();
  }
}
const account=query(`insert into auth.users(id) values ('${auth}');
  insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code) values
    ('${actor}','${auth}','concurrency-${actor.slice(0,8)}@qa.example.test','Concurrency QA','owner');
  select public.crisdal_finance_write('${actor}',gen_random_uuid(),'account',
    '{"title":"Concurrency QA","customer":"Synthetic","date":"2024-10-01","currency":"PEN","amountMinor":50000}','${audit}');`);
const cancel=`select public.crisdal_finance_cancel_request('${actor}','${request}',false,'${audit}');`;
await hold(`select public.crisdal_finance_write('${actor}','${request}','movement',
  jsonb_build_object('accountId','${account}','kind','receipt','currency','PEN','date','2024-10-15',
    'amountMinor',10000,'method','plin','reference','SYNTHETIC-CONCURRENCY','description','Held QA'),'${audit}');`,()=>{
  assert.equal(query(`select count(*) from public.crisdal_finance_requests where request_id='${request}';`),"0");
  assert.equal(query(cancel),"pending");
});
assert.equal(query(cancel),"recorded");
assert.equal(query(`select count(*) from public.crisdal_finance_movements where account_id='${account}';`),"1");

const month="2024-10-01";
const makeVoucher=number=>query(`select public.crisdal_finance_write('${actor}',gen_random_uuid(),'voucher',
  jsonb_build_object('issuerRuc','10000000001','series','EB55','number','${number}','date','2024-10-12',
    'currency','PEN','description','Before correction','amountMinor',50000),'${audit}');`);
const id=parseInt(actor.slice(0,6),16)*2+1;
const first=makeVoucher(id),second=makeVoucher(id+1);
const readExport=()=>JSON.parse(query(`select public.crisdal_finance_monthly_export('${actor}','PEN','${month}','vouchers');`))
  .rows.filter(row=>[first,second].includes(row.id)).map(row=>row.description);
const readWorkbook=()=>JSON.parse(query(`select public.crisdal_finance_monthly_book('${actor}','PEN','${month}');`));
const descriptions=rows=>rows.filter(row=>[first,second].includes(row.id)).map(row=>row.description);
await hold(`update public.crisdal_finance_vouchers set description='After correction' where id in ('${first}','${second}');`,()=>{
  assert.deepEqual(readExport(),["Before correction","Before correction"]);
  const book=readWorkbook();
  assert.deepEqual(descriptions(book.vouchers),descriptions(book.reconciliation));
  assert.deepEqual(descriptions(book.vouchers),["Before correction","Before correction"]);
});
assert.deepEqual(readExport(),["After correction","After correction"]);
assert.deepEqual(descriptions(readWorkbook().reconciliation),["After correction","After correction"]);
if(releaseCandidate){
  const expense=()=>query(`select public.crisdal_finance_write('${actor}',gen_random_uuid(),'movement',
    '{"kind":"expense","currency":"PEN","date":"2024-10-15","amountMinor":5000,"method":"transfer","expenseClass":"other","description":"Concurrent QA"}','${audit}');`);
  const e1=expense(),e2=expense();
  const spend=id=>`select public.crisdal_finance_save_purchase('${actor}',gen_random_uuid(),jsonb_build_object(
    'expenseId','${id}','documentType','invoice','taxId','10000000001','series','F055','number','${first.slice(0,8)}',
    'reviewStatus','reviewed','date','2024-10-15','amountMinor',10000),'${audit}');`;
  await hold(spend(e1),()=>{
    assert.throws(()=>query("set lock_timeout='300ms'; "+spend(e2)),/lock timeout/);
  });
  assert.throws(()=>query(spend(e2)),/FINANCE_PURCHASE_DUPLICATE/);
  assert.equal(query(`select count(*) from public.crisdal_finance_purchase_documents where expense_id in ('${e1}','${e2}');`),"1");
}
console.log("FINANCE_21_CONCURRENCY_OK");
