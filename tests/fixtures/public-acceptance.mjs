// Run from this checkout with PostgreSQL 17 and a migrated, disposable local database.
import assert from "node:assert/strict";
import {createHmac,randomUUID} from "node:crypto";
import {spawn,spawnSync} from "node:child_process";
import {existsSync,mkdirSync} from "node:fs";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import {tmpdir} from "node:os";
import path from "node:path";

const load=createRequire(import.meta.url);
const root="http://127.0.0.1:3100";
const rest="http://127.0.0.1:55488";
const proxy="http://127.0.0.1:55489";
const secret=randomUUID()+randomUUID();
const pg=process.env.FINANCE_PSQL||"psql";
const database="crisdal_public_acceptance";
const output=process.env.PUBLIC_CAPTURE_DIR||path.join(tmpdir(),"crisdal-public-acceptance");
const title="Conferencia corporativa · ensayo sintético";
const slug="conferencia-ensayo";
const cleanEnv=Object.fromEntries(Object.entries(process.env).filter(([key])=>
  ["PATH","SYSTEMROOT","COMSPEC","PATHEXT","TEMP","TMP","HOME","USERPROFILE","LOCALAPPDATA","APPDATA","WINDIR"].includes(key.toUpperCase())));
const tokenBody=Buffer.from(JSON.stringify({role:"service_role",exp:Math.floor(Date.now()/1000)+3600})).toString("base64url");
const tokenInput="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9."+tokenBody;
const token=tokenInput+"."+createHmac("sha256",secret).update(tokenInput).digest("base64url");

function seed(){
  const result=spawnSync(pg,["-X","-q","-v","ON_ERROR_STOP=1","-h","127.0.0.1","-p","55482","-U","postgres","-d",database],{
    encoding:"utf8",windowsHide:true,input:`
do $fixture$
declare
 actor uuid := gen_random_uuid();
 auth_id uuid := gen_random_uuid();
 project uuid := gen_random_uuid();
 cat uuid;
 media_id uuid;
 item record;
begin
 if not exists(select 1 from commercial_promotions where internal_name='QA promocion historica') then
   insert into public.commercial_promotions(internal_name,title,description,cta_label,destination,pages,starts_at,ends_at,status,placement)
     values('QA promocion historica','Promoción sintética','Fixture aislado de un destino comercial histórico.',
       'Consultar promoción sintética','https://wa.me/51992566725?text=Promocion%20sintetica',
       array['events'],now()-interval '1 day',now()+interval '1 day','active','banner');
 end if;
 if exists(select 1 from portfolio_projects where slug='${slug}') then return; end if;
 insert into auth.users(id) values(auth_id);
 insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code)
   values(actor,auth_id,'portafolio@ensayo.test','Operador sintético','owner');
 select id into strict cat from public.portfolio_categories where slug='eventos-corporativos';
 insert into public.portfolio_projects(id,slug,title,category_id,description,service_type,status,featured,published_at,created_by)
   values(project,'${slug}','${title}',cat,'Caso de prueba aislado de una cobertura corporativa. Las tres imágenes son sintéticas.',
    'Fotografía y video','published',true,now(),actor);
 insert into public.portfolio_projects(slug,title,category_id,description,service_type,featured,created_by)
   values('corporativo-borrador-ensayo','Proyecto borrador sintético',cat,'Material de ensayo todavía sin autorización.',
          'Fotografía',true,actor);
 insert into public.publication_consents(project_id,status,scope,evidence_reference,authorized_at,verified_by)
   values(project,'verified','Solo entorno de ensayo','Autorización sintética de QA',now(),actor);
 for item in select * from (values('atril',0),('auditorio',1),('publico',2)) s(label,position)
 loop
   insert into public.media_assets(kind,provider,public_url,alt_text,orientation,mime_type,width,height,created_by,publication_authorized)
     values('image','external','/__qa-public/'||item.label||'.svg','Ensayo sintético: '||item.label,'landscape','image/svg+xml',1200,800,actor,true)
     returning id into media_id;
   insert into public.portfolio_media(project_id,media_asset_id,sort_order) values(project,media_id,item.position);
   if item.position=0 then update public.portfolio_projects set cover_asset_id=media_id where id=project; end if;
 end loop;
end $fixture$;
`
  });
  assert.equal(result.status,0,result.stderr||String(result.error));
}

async function ready(url){
  for(let attempt=0;attempt<120;attempt++){
    try{await fetch(url);return;}catch{await new Promise(resolve=>setTimeout(resolve,350));}
  }
  throw new Error("No responde el servicio local "+url);
}

const api=createServer(async(req,res)=>{
  try{
    if(!req.url?.startsWith("/rest/v1/")||req.method!=="GET"){
      res.writeHead(403).end();
      return;
    }
    const headers={...req.headers};
    for(const key of ["host","connection","accept-encoding"])delete headers[key];
    const remote=await fetch(rest+req.url.slice("/rest/v1".length),{headers});
    res.writeHead(remote.status,{"content-type":remote.headers.get("content-type")||"application/json"});
    res.end(Buffer.from(await remote.arrayBuffer()));
  }catch{res.writeHead(502).end();}
});

function image(label){
  const colors={atril:"#63442e",auditorio:"#283f4a",publico:"#384635"};
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800">
  <rect width="1200" height="800" fill="${colors[label]}"/>
  <rect x="90" y="125" width="1020" height="480" rx="46" fill="#171813" opacity=".55"/>
  <circle cx="600" cy="299" r="84" fill="#fab713"/>
  <path d="M530 430 H670 L639 597 H561 Z" fill="#e2d9c5"/>
  <text x="600" y="685" text-anchor="middle" fill="#f4eee3" font-family="sans-serif" font-size="46">ENSAYO SINTÉTICO · ${label.toUpperCase()}</text>
  </svg>`;
}

function verifyWhatsApp(url,expected,titlePart){
  assert.equal(url.hostname,"wa.me");
  assert.equal(url.pathname,"/"+expected);
  assert(url.searchParams.get("text")?.includes(titlePart),"El contexto de WhatsApp no se conservó");
}

let postgrest,next,browser;
async function main(){
  assert(![".env",".env.local",".env.development",".env.development.local"].some(file=>existsSync(file)),
    "Usa un checkout sin archivos de entorno");
  seed();
  mkdirSync(output,{recursive:true});
  postgrest=spawn(process.env.FINANCE_POSTGREST||"postgrest",[],{
    stdio:["ignore","ignore","inherit"],windowsHide:true,env:{...cleanEnv,
      Path:path.dirname(pg)+";"+process.env.Path,PGRST_DB_URI:`postgresql://postgres@127.0.0.1:55482/${database}`,
      PGRST_DB_SCHEMA:"public",PGRST_DB_ANON_ROLE:"anon",PGRST_JWT_SECRET:secret,
      PGRST_SERVER_HOST:"127.0.0.1",PGRST_SERVER_PORT:"55488",PGRST_LOG_LEVEL:"warn"}
  });
  await ready(rest);
  await new Promise(resolve=>api.listen(55489,"127.0.0.1",resolve));
  next=spawn(process.execPath,["node_modules/next/dist/bin/next","dev","--hostname","127.0.0.1","--port","3100"],{
    stdio:["ignore","inherit","inherit"],windowsHide:true,env:{...cleanEnv,NEXT_TELEMETRY_DISABLED:"1",
      SUPABASE_URL:proxy,SUPABASE_SECRET_KEY:token}
  });
  await ready(root);
  browser=await load(process.env.FINANCE_PLAYWRIGHT||"playwright").chromium.launch({
    executablePath:process.env.FINANCE_CHROMIUM||undefined,
  });
  const context=await browser.newContext({viewport:{width:1440,height:900},reducedMotion:"reduce"});
  const intercepted=[];
  const prematureTracking=[];
  await context.route("**/*",route=>{
    const request=route.request();
    const url=new URL(request.url());
    if(url.hostname==="wa.me"||url.hostname==="api.whatsapp.com"){
      if(!intercepted.some(item=>item.href===url.href))intercepted.push(url);
      return route.fulfill({status:204});
    }
    if(url.origin!==root||request.method()==="POST"){
      if(/facebook|google.*(analytics|tag)|\/api\/lead/.test(url.href))prematureTracking.push(url.hostname+url.pathname);
      return route.abort();
    }
    const asset=url.pathname.match(/^\/__qa-public\/(atril|auditorio|publico)\.svg$/);
    return asset?route.fulfill({contentType:"image/svg+xml",body:image(asset[1])}):route.continue();
  });
  const page=await context.newPage();
  page.setDefaultTimeout(20000);
  await page.goto(root,{waitUntil:"domcontentloaded"});
  await page.addStyleTag({content:"nextjs-portal{display:none!important}"});
  const featured=page.getByRole("article",{name:"Caso destacado"});
  await featured.getByRole("heading",{name:title}).waitFor();
  assert.equal(await featured.locator("img").count(),3);
  assert(await featured.evaluate(el=>Boolean(el.closest("section").compareDocumentPosition(document.querySelector("#coberturas")) & Node.DOCUMENT_POSITION_FOLLOWING)));
  await page.getByRole("complementary",{name:"Preferencias de medición"}).waitFor();
  for(const width of [320,375,390,430,768,1024,1280,1440,1920]){
    await page.setViewportSize({width,height:width<=430?844:900});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),"Overflow en "+width);
    const banner=page.getByRole("complementary",{name:"Preferencias de medición"});
    assert.equal(await banner.evaluate(el=>getComputedStyle(el).position),"relative");
    assert(await banner.getByRole("button",{name:"Solo necesarias"}).evaluate(el=>el.getBoundingClientRect().height>=44));
  }
  await featured.scrollIntoViewIfNeeded();
  await page.screenshot({path:path.join(output,"portada-destacado.png")});
  await page.getByRole("button",{name:"Solo necesarias"}).click();
  await featured.getByRole("link",{name:"Ver caso completo",exact:true}).click();
  await page.waitForURL("**/portafolio/"+slug);
  await page.getByRole("heading",{name:title}).waitFor();
  assert.equal(await page.locator("iframe, video").count(),0);
  await page.setViewportSize({width:390,height:844});
  await page.screenshot({path:path.join(output,"caso-corporativo.png")});
  const quoteLink=page.getByRole("link",{name:"Cotizar un evento como este"});
  const quoteUrl=await quoteLink.getAttribute("href");
  await quoteLink.click();
  await new Promise(resolve=>setTimeout(resolve,400));
  const capturedQuote=intercepted.find(url=>url.href===quoteUrl);
  assert(capturedQuote,"No se interceptó la cotización del caso");
  verifyWhatsApp(capturedQuote,"51987088359",title);
  await page.getByRole("link",{name:"Consultar mi fecha",exact:true}).first().click();
  await page.waitForURL("**/consultar-fecha?**");
  assert.equal(new URL(page.url()).searchParams.get("trabajo"),title);
  const day=page.locator('button[data-status="inquiry"]:enabled,button[data-status="available"]:enabled').first();
  await day.click();
  const inquiryLink=page.getByRole("link",{name:"Prefiero consultar por WhatsApp"});
  await inquiryLink.scrollIntoViewIfNeeded();
  const inquiryUrl=await inquiryLink.getAttribute("href");
  await page.screenshot({path:path.join(output,"consulta-contextual.png")});
  await inquiryLink.click();
  await new Promise(resolve=>setTimeout(resolve,400));
  const capturedInquiry=intercepted.find(url=>url.href===inquiryUrl);
  assert(capturedInquiry,"No se interceptó la consulta de fecha");
  verifyWhatsApp(capturedInquiry,"51987088359",title);
  assert.match(capturedInquiry.searchParams.get("text"),/Fecha solicitada: \d{4}-\d{2}-\d{2}/);

  const verifiedRoutes=[];
  for(const pathname of ["/","/eventos","/portafolio","/portafolio/"+slug,"/paquetes","/planes","/contenido","/contacto",
    "/consultar-fecha","/ruta-crisdal","/gracias"]){
    const response=await page.goto(root+pathname,{waitUntil:"domcontentloaded"});
    assert.equal(response.status(),200,pathname);
    if(pathname==="/eventos"){
      const promotion=page.getByRole("link",{name:"Consultar promoción sintética"});
      await promotion.waitFor();
      verifyWhatsApp(new URL(await promotion.getAttribute("href")),"51987088359","Promocion sintetica");
    }
    for(const href of await page.locator('a[href*="wa.me/"],a[href*="api.whatsapp.com"]').evaluateAll(nodes=>nodes.map(el=>el.href))){
      const url=new URL(href);
      assert(url.pathname==="/51987088359"||
        pathname==="/contacto"&&url.pathname==="/51992566725","Destino inesperado: "+pathname);
    }
    verifiedRoutes.push(pathname);
  }
  const draft=await page.goto(root+"/portafolio/corporativo-borrador-ensayo",{waitUntil:"domcontentloaded"});
  assert.equal(draft.status(),404);
  assert.deepEqual(prematureTracking,[]);
  console.log(JSON.stringify({result:"PUBLIC_ACCEPTANCE_OK",browser:browser.version(),verifiedRoutes,intercepted:intercepted.length}));
}

async function stop(){
  if(browser)await browser.close();
  if(next?.pid){
    if(process.platform==="win32")spawnSync("taskkill",["/PID",String(next.pid),"/T","/F"],{windowsHide:true});
    else next.kill();
  }
  if(postgrest)postgrest.kill();
  if(api.listening){api.closeAllConnections();api.close();}
}

main().then(stop,error=>{console.error(error);process.exitCode=1;return stop();});
