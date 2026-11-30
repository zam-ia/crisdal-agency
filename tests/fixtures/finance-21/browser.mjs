// Run from the checkout root against the synthetic PostgreSQL database described in the handoff.
import assert from "node:assert/strict";
import {createHmac,randomUUID} from "node:crypto";
import {spawn,spawnSync} from "node:child_process";
import {createServer} from "node:http";
import {mkdirSync,readFileSync} from "node:fs";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import path from "node:path";
const loadPackage=createRequire(import.meta.url);
const {chromium}=loadPackage(process.env.FINANCE_PLAYWRIGHT||"playwright");

const pg=process.env.FINANCE_PSQL||"psql";
const postgrest=process.env.FINANCE_POSTGREST||"postgrest";
const output=process.env.FINANCE_CAPTURE_DIR||path.join(tmpdir(),"crisdal-finance-21-captures");
const database="crisdal_finance_21_final_qa";
const root="http://127.0.0.1:3000";
const rest="http://127.0.0.1:55484";
const gatewayUrl="http://127.0.0.1:55485";
const secret=randomUUID()+randomUUID();
const ids=Array.from({length:6},randomUUID);
const actor=ids[2], keySuffix=actor.slice(0,8), audit="a".repeat(64);
const testDate="2025-04-16";
const quoted=value=>"'"+String(value).replaceAll("'","''")+"'";
const json=value=>quoted(JSON.stringify(value))+"::jsonb";
const user=index=>({id:ids[index],email:`actor-${index}-${keySuffix}@qa.example.test`,aud:"authenticated",role:"authenticated",
  app_metadata:{provider:"email"},user_metadata:{},created_at:new Date().toISOString()});
let restChild,next,browser;

function sql(statement) {
  const result=spawnSync(pg,["-X","-Atq","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p","55482","-U","postgres","-d",database],
    {input:statement,encoding:"utf8",windowsHide:true});
  if(result.status!==0)throw new Error(result.stderr||String(result.error));
  return result.stdout.trim();
}
function token(claims){
  const encode=data=>Buffer.from(JSON.stringify(data)).toString("base64url");
  const input=encode({alg:"HS256",typ:"JWT"})+"."+encode({exp:Math.floor(Date.now()/1000)+3600,...claims});
  return input+"."+createHmac("sha256",secret).update(input).digest("base64url");
}
function cookie(index){
  const value={access_token:token({role:"authenticated",sub:ids[index],session_id:ids[index+4]}),
    token_type:"bearer",expires_at:Math.floor(Date.now()/1000)+3600,refresh_token:"synthetic-fixture",user:user(index)};
  return {name:"sb-127-auth-token", value:"base64-"+Buffer.from(JSON.stringify(value)).toString("base64url"),url:root};
}
function write(action,payload){
  return sql(`select public.crisdal_finance_write('${actor}',gen_random_uuid(),${quoted(action)},${json(payload)},'${audit}');`);
}
function ops(action,payload){
  return sql(`select public.crisdal_ops_write('${actor}',gen_random_uuid(),${quoted(action)},${json(payload)},'${audit}');`);
}
function makeAccount(title,amountMinor){
  return write("account",{title,customer:"Cliente Sintetico",currency:"PEN",date:"2025-04-01",amountMinor});
}
const app=createServer(async(req,res)=>{
  const url=new URL(req.url,gatewayUrl);
  function reply(value,status=200){res.writeHead(status,{"content-type":"application/json"});res.end(JSON.stringify(value));}
  try{
    if(url.pathname==="/auth/v1/user"){
      const claims=JSON.parse(Buffer.from(req.headers.authorization?.split(".")[1]||"e30","base64url").toString());
      const index=ids.slice(0,2).indexOf(claims.sub);
      return index<0?reply({message:"Synthetic session required"},401):reply(user(index));
    }
    if(!url.pathname.startsWith("/rest/v1/"))return reply({message:"Fixture endpoint unavailable"},404);
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    const headers=Object.fromEntries(Object.entries(req.headers).filter(([key])=>!["host","connection","content-length","accept-encoding"].includes(key)));
    const response=await fetch(rest+url.pathname.slice("/rest/v1".length)+url.search,{method:req.method,headers,
      body:["HEAD","GET"].includes(req.method)?undefined:Buffer.concat(chunks)});
    res.writeHead(response.status,Object.fromEntries([...response.headers].filter(([key])=>!["connection","transfer-encoding","content-encoding","content-length"].includes(key))));
    res.end(Buffer.from(await response.arrayBuffer()));
  }catch(error){reply({message:error.message},500);}
});
async function ready(url){
  for(let attempt=0;attempt<120;attempt++){
    try{await fetch(url);return;}catch{await new Promise(resolve=>setTimeout(resolve,300));}
  }
  throw new Error("Local service did not respond: "+url);
}
async function open(page,route){
  const result=await page.goto(root+route,{waitUntil:"domcontentloaded"});
  assert.equal(result.status(),200);
  await page.locator("h1").first().waitFor();
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
}
const formFor=page=>page.getByRole("region",{name:"Formulario financiero"});
const findButton=(page,name)=>page.getByRole("button",{name,exact:true});
async function save(page,name){
  const form=formFor(page);
  await findButton(form,name).click();
  try{await form.waitFor({state:"hidden"});}catch(error){console.error(await form.innerText());throw error;}
}
async function changeMonth(page,month){await page.locator('input[type="month"]').fill(month);}
async function connect(){
  sql(`insert into auth.users(id) values ('${ids[0]}'),('${ids[1]}');
    insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code) values
      ('${ids[2]}','${ids[0]}',${quoted(user(0).email)},'Propietario sintetico','owner'),
      ('${ids[3]}','${ids[1]}',${quoted(user(1).email)},'Produccion sintetica','production');
    insert into public.crisdal_os_sessions(provider_session_id,user_id,expires_at,ip_hash) values
      ('${ids[4]}','${ids[2]}',now()+interval '1 hour','${audit}'),
      ('${ids[5]}','${ids[3]}',now()+interval '1 hour','${audit}');`);
  restChild=spawn(postgrest,[],{stdio:["ignore","ignore","inherit"],windowsHide:true,env:{...process.env,
    Path:path.dirname(pg)+";"+process.env.Path,PGRST_DB_URI:`postgresql://postgres@127.0.0.1:55482/${database}`,
    PGRST_DB_SCHEMA:"public",PGRST_DB_ANON_ROLE:"anon",PGRST_JWT_SECRET:secret,
    PGRST_SERVER_HOST:"127.0.0.1",PGRST_SERVER_PORT:"55484",PGRST_LOG_LEVEL:"warn"}});
  await ready(rest);
  await new Promise(resolve=>app.listen(55485,"127.0.0.1",resolve));
  next=spawn(process.execPath,["node_modules/next/dist/bin/next","dev","--hostname","127.0.0.1","--port","3000"],
    {stdio:["ignore","inherit","inherit"],windowsHide:true,env:{...process.env,
      SUPABASE_URL:gatewayUrl,SUPABASE_SECRET_KEY:token({role:"service_role"}),SUPABASE_PUBLISHABLE_KEY:token({role:"anon"}),
      OS_AUDIT_PEPPER:audit,CRISDAL_ISSUER_RUC:""}});
  await ready(root+"/panel/login");
}

async function main(){
  mkdirSync(output,{recursive:true});
  await connect();
  const full=makeAccount("Pago Plin "+keySuffix,10000);
  const withPdf=makeAccount("Ensayo documental "+keySuffix,50000);
  const later=makeAccount("Guardado incierto "+keySuffix,100000);
  const movement=(account,minor,reference)=>write("movement",{kind:"receipt",accountId:account,currency:"PEN",amountMinor:minor,
    date:testDate,method:"transfer",description:"Movimiento de ensayo",reference});
  const first=movement(withPdf,20000,"QA-200-"+keySuffix);
  const second=movement(withPdf,30000,"QA-300-"+keySuffix);
  browser=await chromium.launch({executablePath:process.env.FINANCE_CHROMIUM||undefined});
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:"reduce"});
  await context.addCookies([cookie(0)]);
  await context.route(/^https:\/\//,route=>route.abort());
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  await open(page,"/panel/finanzas?account="+full+"&accion=saldo");
  let form=formFor(page);
  await form.locator('input[name="amount"]').waitFor();
  assert.equal(await form.locator('input[name="amount"]').inputValue(),"100.00");
  await form.locator('input[name="date"]').fill(testDate);
  await form.getByRole("radio",{name:"Plin",exact:true}).check();
  const plinTime=Date.now();
  await save(page,"Guardar cobro");
  const plinMs=Date.now()-plinTime;
  assert.equal(sql(`select amount_minor||':'||method from public.crisdal_finance_movements where account_id='${full}'`),"10000:plin");

  await open(page,"/panel/finanzas?account="+withPdf+"&accion=boleta");
  form=formFor(page);
  const file=form.locator('input[type="file"]');
  await form.getByText("Importar PDF o XML SUNAT",{exact:true}).click();
  assert.equal(await form.locator('input[name="inlineIssuer"]').inputValue(),"");
  assert.equal(await form.locator('input[name="inlineIssuer"]').evaluate(input=>input.required),true);
  for(const [name,message] of [["escaneado",/texto legible/],["cifrado",/protegido con contrase/],
    ["corrupto",/dañado|puede leer/],["cinco-paginas",/cuatro páginas/]]){
    await file.setInputFiles(path.join(import.meta.dirname,name+".pdf"));
    await form.getByRole("alert").filter({hasText:message}).waitFor();
    assert.equal(await findButton(form,"Usar datos revisados").count(),0);
  }
  await file.setInputFiles({name:"limite.pdf",mimeType:"application/pdf",buffer:Buffer.alloc(4*1024*1024+1)});
  await form.getByRole("alert").filter({hasText:/hasta 4 MB/}).waitFor();
  assert.equal(sql(`select count(*) from public.crisdal_finance_vouchers where account_id='${withPdf}'`),"0");
  await file.setInputFiles(path.join(import.meta.dirname,"sin-igv.pdf"));
  await form.getByRole("heading",{name:"Vista previa del PDF"}).waitFor();
  await form.locator("dt").filter({hasText:/^IGV$/}).locator("..").getByText("Sin dato",{exact:true}).waitFor();
  const readTime=Date.now();
  await file.setInputFiles(path.join(import.meta.dirname,"digital.pdf"));
  await form.getByText("Cobertura audiovisual de ensayo y edición de clips sintéticos",{exact:true}).waitFor();
  await form.getByRole("checkbox",{name:/datos extraídos/}).check();
  await findButton(form,"Usar datos revisados").click();
  const pdfMs=Date.now()-readTime;
  assert.equal(await form.locator('input[name="inlineIssuer"]').inputValue(),"10000000001");
  assert.equal(await form.locator('input[name="inlineIgv"]').inputValue(),"0.00");
  assert.equal(await form.locator('input[name="inlineTaxed"]').inputValue(),"500.00");
  assert.equal(await form.locator('input[name="inlineDiscount"]').inputValue(),"25.00");
  const ticket=String(parseInt(keySuffix.slice(0,5),16));
  await form.locator('input[name="inlineNumber"]').fill("EB01-"+ticket);
  await save(page,"Guardar comprobante");
  const voucher=sql(`select id from public.crisdal_finance_vouchers where account_id='${withPdf}' and receipt_id is null and taxed_minor=50000 and igv_minor=0`);
  assert.match(voucher,/^[a-f0-9-]{36}$/);
  await changeMonth(page,"2025-04");
  await findButton(page,"Comprobantes").click();
  const card=page.locator("article").filter({hasText:"EB01-"+ticket});
  await findButton(card,"Conciliar").click();
  const picker=form.getByLabel("Añadir cobro");
  await picker.selectOption(first);
  await picker.selectOption(second);
  await form.locator('input[name="allocationAmount"]').nth(0).fill("200.00");
  await form.locator('input[name="allocationAmount"]').nth(1).fill("300.00");
  await form.locator('textarea[name="reason"]').fill("Conciliacion sintetica de dos abonos");
  await form.scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(output,"escritorio-conciliacion.png")});
  for(const width of [320,390,768,1280,1440]){
    await page.setViewportSize({width,height:width<768?844:900});
    for(const theme of ["light","dark"]){
      await page.evaluate(theme=>{localStorage.setItem("crisdal-os-theme",theme);window.dispatchEvent(new Event("crisdal-os-theme-change"));},theme);
      await page.locator(`[data-os-theme="${theme}"]`).waitFor();
      assert(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
      if(width===390&&theme==="dark"){
        await form.getByRole("heading",{name:"Conciliar comprobante"}).evaluate(el=>el.scrollIntoView({block:"start"}));
        await page.screenshot({path:path.join(output,"movil-conciliacion-oscuro.png")});
      }
    }
  }
  await save(page,"Guardar registro");
  assert.equal(sql(`select count(*)||':'||sum(amount_minor) from public.crisdal_finance_allocations where voucher_id='${voucher}' and active`),"2:50000");

  const link="/panel/finanzas?account="+later+"&accion=adelanto";
  await open(page,link);
  form=formFor(page);
  await form.getByRole("radio",{name:"Yape",exact:true}).check();
  let release, held;
  const responseGate=new Promise(resolve=>{release=resolve;});
  const onHold=new Promise(resolve=>{held=resolve;});
  await page.route("**/api/panel/finance",async route=>{
    if(route.request().method()!=="POST")return route.continue();
    held();await responseGate;
    const response=await route.fetch();
    assert.equal(response.status(),200);
    await route.fulfill({status:503,json:{error:"Respuesta de ensayo perdida después del commit"}});
  });
  await findButton(form,"Guardar cobro").click();
  await onHold;
  const secondTab=await context.newPage();
  await open(secondTab,link);
  await findButton(secondTab,"Verificar guardado").click();
  await secondTab.getByText(/Todavía no hay un resultado confirmado/).waitFor();
  const secondForm=formFor(secondTab);
  await secondForm.getByRole("radio",{name:"Plin",exact:true}).check();
  await findButton(secondForm,"Guardar cobro").click();
  await secondForm.getByText(/Verifica el guardado anterior/).waitFor();
  assert.equal(sql(`select count(*) from public.crisdal_finance_movements where account_id='${later}'`),"0");
  release();
  await form.getByText(/No se pudo confirmar el guardado/).waitFor();
  page.once("dialog",dialog=>dialog.accept());
  await findButton(form,"Cerrar").click();
  await changeMonth(page,"2025-04");
  await page.close();
  await secondTab.close();
  const reopened=await context.newPage();
  await open(reopened,"/panel/finanzas");
  await reopened.reload();
  await findButton(reopened,"Verificar guardado").click();
  await reopened.getByText(/El registro ya estaba guardado/).waitFor();
  assert.equal(sql(`select count(*) from public.crisdal_finance_movements where account_id='${later}'`),"1");

  const clientName="Ficha sintetica "+keySuffix;
  const client=ops("client",{name:clientName,phone:"000"+String(parseInt(keySuffix,16)).padStart(11,"0")});
  const projectTitle="Proyecto sintetico "+keySuffix;
  const quote=ops("quote",{clientId:client,title:projectTitle,currency:"PEN",lines:[{description:"Ensayo"}],
    pricing:{currency:"PEN",totalMinor:75000},totalMinor:75000,terms:"QA",expiresOn:"2099-12-01"});
  ops("quote_send",{id:quote,revision:1});
  ops("quote_accept",{id:quote,reference:"Aceptacion sintetica"});
  await open(reopened,"/panel/clientes");
  const clientCard=reopened.locator("article").filter({has:reopened.getByText(clientName,{exact:true})});
  await clientCard.getByText("Resumen financiero",{exact:true}).click();
  await clientCard.getByText("Vencimiento confirmado pendiente",{exact:true}).waitFor();
  await clientCard.getByRole("link",{name:"Registrar adelanto",exact:true}).waitFor();
  await open(reopened,"/panel/produccion");
  const projectCard=reopened.locator("article").filter({has:reopened.getByText(projectTitle,{exact:true})});
  await projectCard.getByText("Resumen financiero",{exact:true}).click();
  await projectCard.getByText("Flujo del contrato",{exact:true}).waitFor();
  await projectCard.getByRole("link",{name:"Registrar gasto",exact:true}).click();
  form=formFor(reopened);
  await form.locator('input[name="amount"]').fill("25.00");
  await form.locator('input[name="date"]').fill(testDate);
  await form.locator('select[name="expenseCategory"]').selectOption("mobility");
  await form.getByRole("radio",{name:"Efectivo",exact:true}).check();
  await save(reopened,"Guardar gasto");
  await changeMonth(reopened,"2025-04");
  await findButton(reopened,"Movimientos").click();
  const expense=reopened.locator("article").filter({has:reopened.getByText("Gasto · Movilidad",{exact:true})})
    .filter({has:findButton(reopened,"Comprobante de gasto")}).first();
  await findButton(expense,"Comprobante de gasto").click();
  await form.getByLabel("Proveedor o colaborador").fill("Proveedor sintetico");
  await form.getByLabel("Tipo de comprobante").selectOption("invoice");
  await form.getByLabel("Estado documental").selectOption("reviewed");
  await form.locator('input[name="purchaseDate"]').fill("2025-04-15");
  await form.locator('input[name="purchaseAmount"]').fill("24.00");
  await save(reopened,"Guardar registro");
  assert.equal(sql(`select m.amount_minor||':'||d.documented_minor from public.crisdal_finance_movements m
    join public.crisdal_finance_purchase_documents d on d.expense_id=m.id where d.updated_by='${actor}'`),"2500:2400");
  await reopened.getByText("Reportes y exportación",{exact:true}).click();
  const workbookEvent=reopened.waitForEvent("download");
  await findButton(reopened,"Informe completo · XLSX").click();
  const workbook=await workbookEvent;
  const workbookPath=path.join(output,"finanzas-21-ensayo.xlsx");
  await workbook.saveAs(workbookPath);
  assert.equal(readFileSync(workbookPath).subarray(0,2).toString(),"PK");

  const cookieHeader=cookie(1);
  const forbidden=await fetch(root+"/api/panel/finance/workspace",{method:"POST",
    headers:{origin:root,cookie:cookieHeader.name+"="+cookieHeader.value,"content-type":"application/json"},
    body:JSON.stringify({action:"reconciliation",voucher})});
  assert.equal(forbidden.status,403);
  console.log(JSON.stringify({result:"FINANCE_21_BROWSER_OK",captures:output,plinSaveMs:plinMs,pdfReviewAutomationMs:pdfMs}));
}
async function cleanup(){
  if(browser)await browser.close();
  if(next?.pid){
    if(process.platform==="win32")spawnSync("taskkill",["/PID",String(next.pid),"/T","/F"],{windowsHide:true});
    else next.kill();
  }
  if(restChild)restChild.kill();
  if(app.listening){app.closeAllConnections();app.close();}
}
main().then(cleanup,error=>{console.error(error);process.exitCode=1;return cleanup();});
