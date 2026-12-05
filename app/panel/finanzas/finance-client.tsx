"use client";
import { useRouter } from "next/navigation";
import { useCallback,useEffect,useRef,useState } from "react";
import { estimateBreakEven,formatMoney,limaDate,parseMoney,receiptReference, type FinanceMovement,type FinanceSnapshot,type FinanceVoucher } from "../../lib/os/finance/operations";
import styles from "./finance.module.css";
import {financeExport} from "../../lib/os/finance/export";
import {canReuseFinanceWrite,markFinanceWriteUncertain,type PendingFinanceWrite} from "../../lib/os/form-safeguards";
import { useUnsavedNavigation } from "../../ui/os/use-unsaved-navigation";
import { readVoucherItems, sourceLabels } from "./voucher-details";
import { InlineVoucher } from "./inline-voucher";
import {readInlineVoucher} from "../../lib/os/finance/inline-voucher";
import { type FinanceContext, type WorkspaceAccount, type CollectionAction, type AccountResults, financeContextHref, suggestedCollection } from "../../lib/os/finance/workspace";
import { EXPENSE_CATEGORIES, expenseOptions, isExpenseCategory } from "../../lib/os/finance/expense-categories";
import { AccountDirectory, AccountPicker, FinanceOverview, PaymentPlanFields, ReceiptPicker, readInstallments } from "./workspace-controls";
import { financeWorkspace } from "./workspace-request";
import { clearFinanceRequest, financeBrowserIssue, financeRequestKey, readFinanceRequest, reserveFinanceRequest, restoreFinanceRequest, type FinanceRequestMarker, type FinanceRequestState } from "../../lib/os/finance/request-marker";
import { AllocationFields, HistoricalClientFields, PurchaseFields } from "./document-controls";

type Currency="PEN"|"USD";
type Tab="summary"|"accounts"|"movements"|"vouchers";
type Draft={kind:"account"|"plan"|"adjust"|"receipt"|"refund"|"expense"|"voucher"|"correct"|"voidMovement"|"voidVoucher"|"allocate"|"purchase"|"link_client";account?:WorkspaceAccount;collection?:CollectionAction;movement?:FinanceMovement;voucher?:FinanceVoucher};
const expenseConcept=(value:string)=>isExpenseCategory(value)?EXPENSE_CATEGORIES[value]:"";
const methodLabels:Record<string,string>={yape:"Yape",plin:"Plin",cash:"Efectivo",transfer:"Transferencia",card:"Tarjeta",other:"Otro"};
const movementLabels:Record<string,string>={receipt:"Cobro",refund:"Devolución",expense:"Gasto"};
const expenseLabels:Record<string,string>={direct:"Directo del evento",fixed:"Fijo del negocio",other:"Otro gasto"};
const decimal=(minor:number)=> (minor/100).toFixed(2);
const getText=(data:FormData,key:string)=>String(data.get(key)||"").trim();
function PageButtons({offset,total,onChange}:{offset:number;total:number;onChange:(value:number)=>void}){
 return <div className={styles.pagination}><span>{total===0?"0 registros":`${offset+1}–${Math.min(offset+50,total)} de ${total}`}</span><button type="button" disabled={!offset} onClick={()=>onChange(Math.max(0,offset-50))}>Anterior</button><button type="button" disabled={offset+50>=total} onClick={()=>onChange(offset+50)}>Siguiente</button></div>;
}
function BreakEven({currency,fixed}:{currency:Currency;fixed:number}){
 const [values,setValues]=useState({fixed:"",sale:"",variable:""});
 const [result,setResult]=useState<ReturnType<typeof estimateBreakEven>|null>(null);
 const [error,setError]=useState("");
 const money=(n:number)=>formatMoney(n,currency);
 return <section className={styles.section}><div className={styles.sectionHead}><div><span className={styles.eyebrow}>PLANIFICACIÓN</span><h2>¿Cuántos eventos necesito vender?</h2><p>Calcula una meta mensual a partir de tus propios costos y precios. No es una liquidación de impuestos.</p></div></div>
 <form className={styles.formGrid} onSubmit={e=>{e.preventDefault();try{setResult(estimateBreakEven({fixedMinor:parseMoney(values.fixed),averageSaleMinor:parseMoney(values.sale),variableMinor:parseMoney(values.variable)}));setError("");}catch{setResult(null);setError("Revisa los tres importes.");}}}>
 <label>Gastos fijos al mes<input required inputMode="decimal" value={values.fixed} onChange={e=>{setValues({...values,fixed:e.target.value});setResult(null);}} placeholder="Ej. 1500"/></label>
 <label>Precio promedio por evento<input required inputMode="decimal" value={values.sale} onChange={e=>{setValues({...values,sale:e.target.value});setResult(null);}} placeholder="Ej. 1200"/></label>
 <label>Costo variable por evento<input required inputMode="decimal" value={values.variable} onChange={e=>{setValues({...values,variable:e.target.value});setResult(null);}} placeholder="Ej. 400"/></label>
 <div className={styles.formActions}><button type="button" onClick={()=>{setValues({...values,fixed:decimal(fixed)});setResult(null);}}>Usar gastos fijos registrados</button><button className={styles.primary} type="submit">Calcular meta</button></div></form>
 <p className={styles.hint}>Incluye costos futuros y obligaciones en tu presupuesto. Usa importes comparables, con el mismo criterio tributario. Los gastos fijos registrados corresponden al mes elegido y pueden estar incompletos.</p>
 {error&&<p role="alert" className={styles.error}>{error}</p>}
 {result&&<div className={styles.result} role="status">{result.events===null?<><strong>No hay punto de equilibrio con estos valores.</strong><p>El precio debe superar el costo variable de cada evento.</p></>:<><strong>{result.events} evento{result.events===1?"":"s"} al mes</strong><p>Meta de ventas: {money(result.revenueMinor!)}. Cada evento aporta {money(result.contributionMinor)} para cubrir los gastos fijos.</p></>}</div>}</section>;
}
function collectionAmount(account:WorkspaceAccount,action:CollectionAction){
 const suggested=suggestedCollection(account,action);return suggested===null?"":decimal(suggested);
}
export function FinanceClient({actor,canWrite:writeAvailable,canExport,readOnly=false,initialAction,initialCollection="advance",issuerConfigured=false,initialCurrency="PEN",initialAccount,context}:{actor:string;canWrite:boolean;canExport:boolean;readOnly?:boolean;initialAction?:"receipt"|"expense"|"voucher";initialCollection?:CollectionAction;issuerConfigured?:boolean;initialCurrency?:Currency;initialAccount?:WorkspaceAccount;context?:FinanceContext}){
 const router=useRouter();
 const [browserIssue,setBrowserIssue]=useState<string|null>(null);
 const canWrite=writeAvailable&&!browserIssue;
 const [currency,setCurrency]=useState<Currency>(initialCurrency);
 const [month,setMonth]=useState(()=>limaDate().slice(0,7));
 const [tab,setTab]=useState<Tab>(()=>context&&!initialAction?"accounts":"summary");
 const [offsets,setOffsets]=useState({accountOffset:0,movementOffset:0,voucherOffset:0});
 const [revision,setRevision]=useState(0);
 const [snapshot,setSnapshot]=useState<FinanceSnapshot|null>(null);
 const [loadError,setLoadError]=useState("");
 const [notice,setNotice]=useState("");
 const [formError,setFormError]=useState("");
 const [draft,setDraft]=useState<Draft|null>(()=>canWrite&&initialAction?{kind:initialAction,account:initialAccount,collection:initialCollection}:null);
 const [expenseClass,setExpenseClass]=useState<keyof typeof expenseOptions>(initialAccount?"direct":"other");
 const [method,setMethod]=useState("");
 const [accountChoice,setAccountChoice]=useState(initialAccount?.id ?? "");
 const [remoteAccount,setRemoteAccount]=useState(initialAccount);
 const [formVersion,setFormVersion]=useState(0);
 const formHeading=useRef<HTMLHeadingElement>(null);
 const [followup,setFollowup]=useState<Draft|null>(null);
 const [marker,setMarker]=useState<FinanceRequestMarker|null>(null);
 const [checkedMarker,setCheckedMarker]=useState(false);
 const [checking,setChecking]=useState(false);
 const [continueToVoucher,setContinueToVoucher]=useState(false);
 const [receiptValues,setReceiptValues]=useState(()=>({amount:initialAccount&&initialAction==="receipt"?collectionAmount(initialAccount,initialCollection):"",description:initialAccount&&initialAction==="receipt"?"Cobro · "+initialAccount.title:"",date:limaDate()}));
 const [busy,setBusy]=useState(false);
 const [exporting,setExporting]=useState(false);
 const retry=useRef<PendingFinanceWrite|null>(null);
 const formDirty=useRef(false);
 const inFlight=useRef(false);
 const checkingRequest=useRef(false);
 const query=new URLSearchParams({currency,month,...Object.fromEntries(Object.entries(offsets).map(([k,v])=>[k,String(v)]))}).toString();
 const [loadedKey,setLoadedKey]=useState("");
 const current=loadedKey===query?snapshot:null;
 const error=loadedKey===query?loadError:"";
 const money=(n:number)=>formatMoney(n,currency);
 useEffect(()=>{
   const controller=new AbortController();
   void fetch("/api/panel/finance?"+query,{signal:controller.signal,cache:"no-store"}).then(async r=>{
     const data=await r.json();
     if(!r.ok)throw new Error(data.error||"No se pudo cargar.");
     if(!controller.signal.aborted){setSnapshot(data as FinanceSnapshot);setLoadError("");setLoadedKey(query);}
   }).catch(e=>{if(!controller.signal.aborted){setSnapshot(null);setLoadError(e instanceof Error?e.message:"Error de conexión.");setLoadedKey(query);}});
   return ()=>controller.abort();
 },[query,revision]);
 useEffect(()=>{
   if(!writeAvailable&&!readOnly)return;
   let active=true;
   queueMicrotask(()=>{if(active&&writeAvailable)setBrowserIssue(financeBrowserIssue());});
   void restoreFinanceRequest(actor).then(value=>{if(active)setMarker(value);}).catch(()=>{});
   const sync=(event:StorageEvent)=>{
     if(event.key!==financeRequestKey(actor)&&event.key!==null)return;
     try{setMarker(readFinanceRequest(actor));setCheckedMarker(false);}catch{/* El próximo guardado verifica si el almacenamiento está disponible. */}
     if(!inFlight.current)setRevision(value=>value+1);
   };
   window.addEventListener("storage",sync);
   return ()=>{active=false;window.removeEventListener("storage",sync);};
 },[actor,writeAvailable,readOnly]);
 useEffect(()=>{if(formVersion>0)formHeading.current?.focus();},[formVersion]);
 const leaveState = useCallback(() => ({
   writing: inFlight.current,
   warning: retry.current?.uncertain
     ? "El servidor no confirmó el último guardado. Antes de repetir la operación, revisa los registros. ¿Salir de este formulario?"
     : formDirty.current ? "Tienes datos sin guardar. ¿Descartarlos?" : "",
 }), []);
 useUnsavedNavigation(leaveState);

 function mayDiscard() {
   const { writing, warning } = leaveState();
   return !writing && (!warning || window.confirm(warning));
 }
 function closeDraft() {
   if (!mayDiscard()) return;
   setDraft(null);
   retry.current = null;
   formDirty.current = false;
   setFormError("");
 }
 function open(next:Draft){
   if(!mayDiscard())return;
   formDirty.current=false;setContinueToVoucher(false);
   setReceiptValues({amount:next.kind==="receipt"&&next.account?collectionAmount(next.account,next.collection??"advance"):"",description:next.kind==="receipt"&&next.account?"Cobro · "+next.account.title:"",date:limaDate()});
   setDraft(next);setFormVersion(n=>n+1);setExpenseClass(next.account?"direct":"other");setMethod("");
   setAccountChoice(next.account?.id||next.voucher?.account_id||next.movement?.account_id||"");setRemoteAccount(next.account);
   setFollowup(null);setNotice("");setFormError("");retry.current=null;
 }
 function selectAccount(id:string,account?:WorkspaceAccount){
   setAccountChoice(id);setRemoteAccount(account);
   if(draft?.kind==="receipt"&&account){
     const action=draft.collection??"advance";
     setReceiptValues(v=>({...v,amount:!v.amount||(remoteAccount&&v.amount===collectionAmount(remoteAccount,action))?collectionAmount(account,action):v.amount,description:!v.description||(remoteAccount&&v.description===("Cobro · "+remoteAccount.title).slice(0,240))?("Cobro · "+account.title).slice(0,240):v.description}));
   }
 }
 async function verifyRequest(cancel=false){
   if(!marker||inFlight.current||checkingRequest.current||(cancel&&!canWrite))return;
   if(cancel&&!window.confirm("¿Cerrar este intento? Si sigue en curso, el registro se comprobará antes de permitir otro guardado."))return;
   checkingRequest.current=true;setChecking(true);
   try{
     const result=await financeWorkspace<{state:FinanceRequestState}>({action:cancel?"cancel_request":"request",...marker});
     if(result.state==="recorded"||result.state==="cancelled"){
       const next=await clearFinanceRequest(actor,marker);
       setMarker(next);setCheckedMarker(false);
       if(retry.current?.id===marker.requestId){retry.current=null;formDirty.current=false;setDraft(null);setFormError("");}
       setRevision(value=>value+1);
       setNotice(result.state==="recorded"?"El registro ya estaba guardado. Consulta los movimientos antes de continuar.":"El intento quedó cerrado. Puedes iniciar un registro nuevo.");
     }else{
       setCheckedMarker(true);
       setNotice(cancel?"El intento aún puede estar procesándose. Vuelve a verificar en unos segundos.":"Todavía no hay un resultado confirmado. El intento sigue protegido.");
     }
   }catch{setNotice("No se pudo verificar la solicitud. Reintenta la consulta.");}
   finally{checkingRequest.current=false;setChecking(false);}
 }
 function switchFilters(nextCurrency:Currency,nextMonth:string){if(exporting||!mayDiscard())return;formDirty.current=false;retry.current=null;setCurrency(nextCurrency);setMonth(nextMonth);setOffsets({accountOffset:0,movementOffset:0,voucherOffset:0});setDraft(null);setNotice("");}
 function page(field:keyof typeof offsets,value:number){if(!mayDiscard())return;formDirty.current=false;retry.current=null;setOffsets(old=>({...old,[field]:value}));setDraft(null);}
 async function submit(e:React.FormEvent<HTMLFormElement>){
   e.preventDefault();if(!draft||busy||inFlight.current||checkingRequest.current||!canWrite)return;
   const d=new FormData(e.currentTarget),s=(k:string)=>getText(d,k),optional=(k:string)=>s(k)||null;
   let payload:Record<string,unknown>;
   try{
     if(draft.kind==="voidMovement"||draft.kind==="voidVoucher")payload={action:draft.kind==="voidMovement"?"void_movement":"external_void_voucher",id:draft.movement?.id||draft.voucher?.id,reason:s("reason")};
     else if(draft.kind==="adjust")payload={action:"adjust_account",accountId:draft.account?.id,amountMinor:parseMoney(s("amount")),reason:s("reason"),invalidatePlan:d.get("invalidatePlan")==="yes"?true:undefined};
     else if(draft.kind==="account")payload={action:"account",currency,clientId:s("clientId"),title:s("title"),customer:s("customer"),date:s("date"),eventDate:optional("eventDate"),amountMinor:parseMoney(s("amount")),reference:optional("reference")};
     else if(draft.kind==="link_client")payload={action:"associate_client",accountId:draft.account?.id,clientId:s("clientId"),
       previousClientId:draft.account?.client_id??null,confirmed:d.get("confirmClient")==="yes"};
     else if(draft.kind==="allocate"){
       if(!d.has("reconciliationRevision"))throw new Error("Consulta el estado del comprobante antes de guardar.");
       const amounts=d.getAll("allocationAmount");
       payload={action:"save_allocations",voucherId:draft.voucher?.id,revision:Number(s("reconciliationRevision")),reason:s("reason"),
         allocations:d.getAll("allocationReceipt").map((receiptId,index)=>({receiptId,amountMinor:parseMoney(String(amounts[index]??""))}))};
     }else if(draft.kind==="purchase"){
       if(s("purchaseReady")!=="yes")throw new Error("Espera a que cargue el comprobante de gasto.");
       payload={action:"save_purchase",expenseId:draft.movement?.id,supplier:optional("supplier"),documentType:s("purchaseType"),
         series:optional("purchaseSeries"),number:optional("purchaseNumber"),date:optional("purchaseDate"),taxId:optional("purchaseTaxId"),
         amountMinor:s("purchaseAmount")?parseMoney(s("purchaseAmount")):null,reviewStatus:s("reviewStatus")||"pending",privateReference:optional("purchaseReference"),
         sharedExpenseId:optional("sharedExpenseId"),confirmShared:d.get("confirmShared")==="yes"?true:undefined};
     }
     else if(draft.kind==="plan"&&draft.account)payload={action:"payment_plan",accountId:draft.account.id,preference:s("preference"),installments:readInstallments(d,draft.account.total_minor)};
     else if(draft.kind==="voucher"||draft.kind==="correct")payload={action:draft.kind==="correct"?"correct_voucher":"voucher",...(draft.kind==="correct"?{id:draft.voucher?.id,reason:s("reason")}:{}),accountId:optional("accountId"),receiptId:accountChoice?optional("receiptId"):null,currency,...readInlineVoucher(d,issuerConfigured&&!draft.voucher,draft.voucher),sourceKind:s("sourceKind"),importIssuerRuc:optional("importIssuerRuc")??undefined,items:readVoucherItems(d)};
     else payload={action:"movement",kind:draft.kind,currency,accountId:draft.kind==="expense"&&expenseClass!=="direct"?null:optional("accountId"),amountMinor:parseMoney(s("amount")),date:s("date"),method:s("method"),expenseClass:draft.kind==="expense"?expenseClass:null,expenseCategory:draft.kind==="expense"?s("expenseCategory"):undefined,description:s("description")||(draft.kind==="expense"?expenseConcept(s("expenseCategory")):draft.kind==="receipt"?"Cobro · "+(remoteAccount?.title??draft.account?.title??"Contrato"):""),reference:optional("reference")};
   }catch(e){setFormError(e instanceof Error?e.message:"Importe inválido.");return;}
   const nextVoucher=draft.kind==="receipt"&&d.get("nextVoucher")==="yes";
   const paymentPayload=payload;
   if(nextVoucher){
     try{const voucher={...readInlineVoucher(d,issuerConfigured),items:readVoucherItems(d),sourceKind:s("sourceKind"),importIssuerRuc:optional("importIssuerRuc")??undefined};const receipt={...payload};delete receipt.action;payload={action:"receipt_with_voucher",receipt,voucher};}
     catch(e){setFormError(e instanceof Error?e.message:"Revisa la boleta.");return;}
   }

   const body=JSON.stringify(payload);
   if(!canReuseFinanceWrite(retry.current,body)){setFormError("El guardado anterior no fue confirmado. Reintenta con exactamente los mismos datos o revisa tus registros antes de iniciar otra operación.");return;}
   if(retry.current?.body!==body)retry.current={body,id:crypto.randomUUID(),uncertain:false};
   const requestId = retry.current.id;
   let generatedReference:string|null=null;
   if (draft.kind === "receipt") {
     const reference=receiptReference(typeof paymentPayload.reference === "string" ? paymentPayload.reference : null, String(paymentPayload.method), requestId);
     if(paymentPayload.method==="cash"&&!paymentPayload.reference)generatedReference=reference;
     if(nextVoucher){(payload.receipt as Record<string,unknown>).reference=reference;}else payload.reference=reference;
   }
   const attempt={requestId,combined:nextVoucher};
   inFlight.current=true;setBusy(true);setFormError("");
   try{
     const existing=await reserveFinanceRequest(actor,attempt);
     if(existing){
       retry.current=null;setMarker(existing);setFormError("Verifica el guardado anterior antes de iniciar otro registro.");
       inFlight.current=false;setBusy(false);return;
     }
   }catch(error){
     retry.current=null;inFlight.current=false;setBusy(false);
     setFormError(financeBrowserIssue()??(error instanceof Error&&error.message.includes("guardados entre pestañas")?error.message:"Habilita el almacenamiento del navegador para guardar con protección contra duplicados."));
     return;
   }
   setMarker(attempt);setCheckedMarker(false);
   try{
     const response=await fetch("/api/panel/finance",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...payload,requestId})});
     const result=await response.json();
     if (!response.ok) {
       if (response.status >= 500 || response.status === 408) {
         retry.current = markFinanceWriteUncertain(retry.current);
       }
       if (!retry.current?.uncertain){retry.current=null;setMarker(await clearFinanceRequest(actor,attempt));}
       setFormError(retry.current?.uncertain
         ? "No se pudo confirmar el guardado. Reintenta con los mismos datos o revisa tus registros."
         : result.error || "No se pudo guardar.");
       return;
     }
     if(!result.ok||typeof result.id!=="string")throw new Error("No se confirmó el guardado.");
     setMarker(await clearFinanceRequest(actor,attempt));
     formDirty.current=false;
     setNotice(draft.kind==="voucher"||draft.kind==="correct"?"Boleta registrada internamente. No se ha enviado nada a SUNAT."
       :draft.kind==="allocate"?"Conciliación guardada. Los movimientos de caja se conservan.":"Registro guardado correctamente.");
     if(nextVoucher){setNotice("Cobro y boleta SUNAT guardados y vinculados. El importe se suma una vez a caja."+ (generatedReference?" Referencia de efectivo: "+generatedReference:""));setTab("vouchers");}
     else if(draft.kind==="receipt"){
       const movement:FinanceMovement={id:result.id,account_id:String(paymentPayload.accountId),kind:"receipt",currency,amount_minor:Number(paymentPayload.amountMinor),occurred_on:String(paymentPayload.date),method:String(paymentPayload.method),description:String(paymentPayload.description),reference:generatedReference??(paymentPayload.reference as string|null),expense_class:null,status:"posted",void_reason:null};
       const previous=remoteAccount??draft.account;
       const followupAccount=previous?{...previous,received_minor:previous.received_minor+movement.amount_minor,pending_minor:Math.max(0,previous.pending_minor-movement.amount_minor)}:undefined;
       setFollowup({kind:"voucher",movement,account:followupAccount});
       const text="Cobro guardado. Comprobante pendiente de revisar."+(generatedReference?" Referencia de efectivo: "+generatedReference:"");
       setNotice(text);
       void financeWorkspace<AccountResults>({action:"accounts",account:movement.account_id}).then(({accounts})=>{
         const confirmed=accounts[0];
         if(!confirmed)return;
         setNotice(current=>current===text?text+" Saldo actual "+formatMoney(confirmed.pending_minor,currency)+".":current);
         setFollowup(current=>current?.movement?.id===movement.id?{...current,account:confirmed}:current);
         setRemoteAccount(current=>current?.id===confirmed.id?confirmed:current);
       }).catch(()=>{});
     }
     setDraft(null);setContinueToVoucher(false);
     retry.current=null;setRevision(x=>x+1);
   }catch(e){retry.current=markFinanceWriteUncertain(retry.current);setFormError((e instanceof Error?e.message+" ":"")+"No se pudo confirmar. Reintenta con los mismos datos; si cierras, revisa los registros antes de repetir.");}
   finally{inFlight.current=false;setBusy(false);}
 }
 async function downloadMonthly(kind:"vouchers"|"movements"|"purchases"|"workbook"){
  if(exporting||busy)return;
  setExporting(true);
  try{
   const params=new URLSearchParams({currency,month,kind});
   const response=await fetch("/api/panel/finance/export?"+params,{cache:"no-store"});
   if(!response.ok){const data=await response.json().catch(()=>null);throw new Error(data?.error||"No se pudo exportar.");}
   const blob=await response.blob(),url=URL.createObjectURL(blob);const link=document.createElement("a");link.href=url;link.download=kind==="workbook"?`crisdal-finanzas-${month}-${currency}.xlsx`:`crisdal-${kind==="vouchers"?"boletas":kind==="purchases"?"compras":"movimientos"}-${month}-${currency}.csv`;document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);setNotice("Informe solicitado. Contiene información contable privada; compártelo solo por un canal autorizado.");
  }catch(e){setNotice(e instanceof Error?e.message:"No se pudo exportar el mes.");}finally{setExporting(false);}
 }
 function download(){
  if(!current||busy)return;
  try{
   const content=financeExport(current,tab);
   const offset=tab==="accounts"?offsets.accountOffset:tab==="movements"?offsets.movementOffset:tab==="vouchers"?offsets.voucherOffset:0;
   const scope=tab==="summary"?"resumen":"pagina-"+(Math.floor(offset/50)+1);
   const url=URL.createObjectURL(new Blob([content],{type:"text/csv;charset=utf-8"}));
   const link=document.createElement("a");link.href=url;link.download="crisdal-"+tab+"-"+currency+"-"+month+"-"+scope+".csv";document.body.appendChild(link);link.click();link.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
   setNotice("Se solicitó la descarga del informe. Conserva el archivo en un lugar seguro.");
  }catch{setNotice("No se pudo preparar el informe. Actualiza los datos y reintenta.");}
 }
 const totals=current?.totals;
 const net=totals?totals.received_minor-totals.refunded_minor:0;
 const result=totals?net-totals.expenses_minor:0;
 const maxBar=current?Math.max(1,...current.trend.flatMap(x=>[x.received_minor,x.expenses_minor+x.refunded_minor])):1;
 const linkedReceipt=draft?.kind==="voucher"&&draft.movement?.kind==="receipt"?draft.movement:undefined;
 const chosenAccount=remoteAccount?.id===accountChoice?remoteAccount:current?.accounts.find(a=>a.id===accountChoice);
 const selectedVoucher=draft?.voucher;
 const isVoucher=draft?.kind==="voucher"||draft?.kind==="correct";
 const isVoid=draft?.kind==="voidMovement"||draft?.kind==="voidVoucher";
 return <div className={styles.page}>
 <header className={styles.header}><div><span className={styles.eyebrow}>CRISDAL OS · CONTROL FINANCIERO</span><h1>Tu dinero, claro.</h1><p>Lo que entró, lo que salió y lo que todavía te deben. Las boletas se registran aquí, pero se emiten únicamente en SUNAT.</p></div><div className={styles.filters}><label>Mes<input type="month" min="2000-01" max="2099-12" value={month} disabled={busy} onChange={e=>{if(e.target.value)switchFilters(currency,e.target.value);}}/></label><label>Moneda<select value={currency} disabled={busy} onChange={e=>switchFilters(e.target.value as Currency,month)}><option value="PEN">Soles (PEN)</option><option value="USD">Dólares (USD)</option></select></label></div></header>
 {notice&&<div className={styles.success} role="status">{notice} {followup&&<button type="button" onClick={()=>open(followup)}>Registrar comprobante SUNAT</button>}</div>}
 {(readOnly||browserIssue)&&<p className={styles.section} role="status">{readOnly?"Finanzas está en modo de solo lectura. Puedes consultar registros y descargar informes.":browserIssue}</p>}
 {marker&&!busy&&<div className={styles.error}><p>Hay una solicitud sin verificar.</p><div className={styles.rowActions}><button type="button" disabled={checking} onClick={()=>void verifyRequest()}>{checking?"Consultando…":"Verificar guardado"}</button>{checkedMarker&&canWrite&&<button type="button" disabled={checking} onClick={()=>void verifyRequest(true)}>Cerrar intento pendiente</button>}</div></div>}
 {error?<section className={styles.section}><h2>Finanzas no está disponible</h2><p>{error} No se mostrarán saldos ficticios.</p><button type="button" onClick={()=>setRevision(x=>x+1)}>Reintentar</button></section>:!current?<section className={styles.section} aria-busy="true">Cargando información financiera…</section>:<>
 {canWrite&&<div className={styles.quick}><button className={styles.primary} type="button" disabled={busy} onClick={()=>open({kind:"receipt"})}>Registrar cobro</button><button type="button" disabled={busy} onClick={()=>open({kind:"expense"})}>Registrar gasto</button><button type="button" disabled={busy} onClick={()=>open({kind:"voucher"})}>Importar comprobante</button></div>}
 {draft&&canWrite&&<section className={`${styles.section} ${styles.entryForm}`} aria-label="Formulario financiero"><div className={styles.sectionHead}><div><span className={styles.eyebrow}>REGISTRO INTERNO</span><h2 ref={formHeading} tabIndex={-1}>{({plan:"Plan de cobro y comprobante",account:"Registrar contrato anterior",adjust:"Corregir importe contratado",receipt:"Registrar cobro",refund:"Registrar devolución",expense:"Registrar gasto",voucher:"Registrar boleta emitida",correct:"Corregir datos de boleta",allocate:"Conciliar comprobante",link_client:"Vincular cliente del CRM",purchase:"Comprobante de gasto",voidMovement:"Anular registro de movimiento",voidVoucher:"Registrar baja informada en SUNAT"})[draft.kind]}</h2></div><button type="button" disabled={busy} onClick={closeDraft}>Cerrar</button></div>
 <form key={formVersion} className={styles.formGrid} aria-busy={busy} onChangeCapture={()=>{formDirty.current=true;}} onSubmit={submit}><fieldset className={styles.formFields} disabled={busy}>
 {draft.kind==="receipt"&&<p className={styles.full}>Registra el pago recibido. Puedes asociar una boleta emitida ahora o después.</p>}
 {draft.kind==="allocate"&&selectedVoucher?<AllocationFields voucherId={selectedVoucher.id} revision={revision}/>:draft.kind==="purchase"&&draft.movement?<PurchaseFields expense={draft.movement.id} revision={revision} currency={currency}/>:draft.kind==="link_client"&&draft.account?<HistoricalClientFields currency={currency} existing={draft.account}/>:isVoid?<><p className={styles.full}>{draft.kind==="voidVoucher"?"Confirma primero la baja real en SUNAT. Esta acción solo cambia nuestro registro interno y no devuelve dinero.":"Esta acción conserva el historial y excluye el movimiento de los cálculos. No ejecuta un reembolso."}</p><label className={styles.full}>Motivo y referencia de respaldo<textarea name="reason" required minLength={3} maxLength={240}/></label></>:draft.kind==="adjust"?<><p className={styles.full}>{draft.account?.title} · Cobrado neto: {money((draft.account?.received_minor||0)-(draft.account?.refunded_minor||0))}</p><label>Importe contratado correcto<input required name="amount" inputMode="decimal" defaultValue={decimal(draft.account?.total_minor||0)}/></label><label>Motivo<textarea name="reason" required minLength={3} maxLength={240}/></label>{Boolean(draft.account?.installments?.length)||formError.includes("cuotas acordadas")?<label className={styles.checkRow}><input type="checkbox" name="invalidatePlan" value="yes"/><span>Si cambia el importe, retirar las cuotas del calendario y conservarlas en el historial.</span></label>:null}</>:draft.kind==="plan"&&draft.account?<PaymentPlanFields account={draft.account}/>:<>
 {draft.kind==="account"?<HistoricalClientFields currency={currency}/>:<>
 {draft.kind==="expense"&&<><label>Destino del gasto<select value={expenseClass} onChange={e=>setExpenseClass(e.target.value as keyof typeof expenseOptions)}>{Object.entries(expenseLabels).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></label><label>Categoría sugerida<select name="expenseCategory" key={expenseClass} defaultValue="other">{expenseOptions[expenseClass].map(value=><option key={value} value={value}>{EXPENSE_CATEGORIES[value]}</option>)}</select><small>Se usa como concepto si no escribes otro.</small></label></>}
 {(draft.kind!=="expense"||expenseClass==="direct")&&<AccountPicker currency={currency} context={context} value={accountChoice} fallback={chosenAccount} revision={revision} required={!isVoucher} onSelect={selectAccount}/>}
 </>}
 {isVoucher?<>
   <InlineVoucher busy={busy} issuerConfigured={issuerConfigured} voucher={selectedVoucher} customer={chosenAccount?.customer??""} amount={linkedReceipt?decimal(linkedReceipt.amount_minor):""} description={linkedReceipt?.description??""} date={limaDate()} currency={currency} paymentMinor={linkedReceipt?.amount_minor}/>
   {accountChoice&&!selectedVoucher?.reconciliation_revision&&<ReceiptPicker key={accountChoice} account={accountChoice} linked={linkedReceipt?.account_id===accountChoice?linkedReceipt:undefined} voucherReceipt={selectedVoucher?.account_id===accountChoice?selectedVoucher?.receipt_id:null} currency={currency} revision={revision}/>}
   {draft.kind==="correct"&&<label>Motivo de corrección interna<textarea name="reason" required minLength={3} maxLength={240}/></label>}
 </>:<>
   <label>Importe ({currency})<input required name="amount" inputMode="decimal" placeholder="Ej. 500.00" value={draft.kind==="receipt"?receiptValues.amount:undefined} onChange={e=>{if(draft.kind==="receipt")setReceiptValues(v=>({...v,amount:e.target.value}));}}/></label>
   <label>Fecha {draft.kind==="account"?"de contratación":"del movimiento"}<input type="date" name="date" required max={limaDate()} defaultValue={limaDate()} onChange={e=>{if(draft.kind==="receipt")setReceiptValues(v=>({...v,date:e.target.value}));}}/></label>
   {draft.kind!=="account"&&<fieldset className={styles.paymentChips + " " + styles.full}><legend>Medio de pago</legend>{Object.entries(methodLabels).map(([v,l])=><label key={v}><input type="radio" name="method" required checked={method===v} value={v} onChange={()=>setMethod(v)}/><span>{l}</span></label>)}</fieldset>}
   <details className={styles.full} open={draft.kind==="refund"?true:undefined}><summary>Concepto y referencia</summary><div className={styles.inlineTax}>
     {draft.kind!=="account"&&<label>Concepto <input name="description" required={draft.kind==="refund"} maxLength={240} value={draft.kind==="receipt"?receiptValues.description:undefined} placeholder={draft.kind==="expense"?"Opcional si eliges categoría":"Concepto del movimiento"} onChange={e=>{if(draft.kind==="receipt")setReceiptValues(v=>({...v,description:e.target.value}));}}/></label>}
     <label>Referencia de operación (opcional)<input name="reference" maxLength={160} placeholder="N.º de operación"/>{draft.kind==="receipt"&&<small>En efectivo se genera una referencia si dejas este dato vacío.</small>}</label>
   </div></details>
 </>}
 </>}
 {draft.kind === "receipt" && <>
   <div className={styles.full + " " + styles.checkRow}>
     <input id="next-voucher" type="checkbox" name="nextVoucher" value="yes" checked={continueToVoucher} onChange={(event) => setContinueToVoucher(event.target.checked)} aria-describedby="next-voucher-help" aria-controls={continueToVoucher?"inline-voucher":undefined} />
     <span><label htmlFor="next-voucher">Registrar también la boleta emitida en SUNAT</label><small id="next-voucher-help">Se despliegan los datos de la boleta y se guardan juntos, sin duplicar el ingreso.</small></span>
   </div>
   {continueToVoucher && <InlineVoucher busy={busy} issuerConfigured={issuerConfigured} customer={chosenAccount?.customer??draft.account?.customer??""} amount={receiptValues.amount} description={receiptValues.description} date={receiptValues.date} currency={currency} inline/>}
 </>}
 {formError&&<p className={styles.error} role="alert">{formError}</p>}
 <div className={styles.formActions}><button type="submit" className={styles.primary} disabled={busy}>{busy?"Guardando…":draft.kind==="receipt"&&continueToVoucher?"Guardar cobro y boleta":draft.kind==="receipt"?"Guardar cobro":draft.kind==="expense"?"Guardar gasto":isVoucher?"Guardar comprobante":"Guardar registro"}</button><button type="button" disabled={busy} onClick={closeDraft}>Cancelar</button></div>
 </fieldset></form></section>}
 <nav className={styles.tabs} aria-label="Secciones de finanzas">{([["summary","Resumen"],["accounts","Por cobrar"],["movements","Movimientos"],["vouchers","Comprobantes"]] as const).map(([v,l])=><button key={v} type="button" aria-pressed={tab===v} disabled={busy} onClick={()=>setTab(v)}>{l}</button>)}</nav>
 {canExport&&<details className={styles.section}><summary>Reportes y exportación</summary><div className={styles.accountingExport}><div><span className={styles.eyebrow}>PARA CONTABILIDAD</span><h2>Registros del mes</h2><p>Todos los registros del periodo y moneda elegidos, incluso los que están en otras páginas. Incluye bajas y anulaciones identificadas. No es un libro tributario oficial.</p></div><div className={styles.rowActions}><button type="button" disabled={exporting||busy} onClick={()=>void downloadMonthly("vouchers")}>{exporting?"Preparando…":"Boletas del mes · CSV"}</button><button type="button" disabled={exporting||busy} onClick={()=>void downloadMonthly("movements")}>Cobros y gastos del mes · CSV</button><button type="button" disabled={exporting||busy} onClick={()=>void downloadMonthly("purchases")}>Comprobantes de gasto · CSV</button><button type="button" disabled={exporting||busy} onClick={()=>void downloadMonthly("workbook")}>Informe completo · XLSX</button></div><small>Las boletas incluyen nombre y documento del cliente. Conserva los originales por tu canal autorizado.</small></div>
 <div className={styles.exportBar}><div><strong>{tab==="summary"?"Informe del mes seleccionado":"Exportación de la página actual"}</strong><p>{tab==="summary"?"Incluye totales reales y saldo global por cobrar en la moneda elegida.":"Incluye únicamente los registros de esta página. No incluye DNI, RUC ni nombres de clientes como campos separados."}</p></div><button type="button" disabled={busy} onClick={download}>{tab==="summary"?"Descargar resumen CSV":"Descargar esta página CSV"}</button></div></details>}
 {tab==="summary"&&totals&&<>
 <div className={styles.metrics}>{[
 ["Dinero que entró",money(net),"Cobros menos devoluciones"],
 ["Dinero que salió",money(totals.expenses_minor),"Gastos pagados"],
 ["Resultado de caja",money(result),"Entradas menos salidas del mes; no es el saldo bancario"],
 ["Aún por cobrar",money(current.open_balance_minor),"Saldo de todos los contratos"],
 ["Boletas registradas",money(totals.documented_minor),`${totals.voucher_count} comprobantes vigentes · no se suman a caja`],
 ].map(([title,value,hint])=><article key={title} className={styles.metric}><span>{title}</span><strong>{value}</strong><small>{hint}</small></article>)}</div>
 <FinanceOverview currency={currency} revision={revision} recent={current.movements} onAccount={id=>{if(mayDiscard())router.push(financeContextHref({account:id}));}} onVoucher={period=>{if(mayDiscard()){setMonth(period);setOffsets({accountOffset:0,movementOffset:0,voucherOffset:0});setTab("vouchers");setDraft(null);formDirty.current=false;retry.current=null;}}}/>
 <section className={styles.section}><h2>Cómo va el negocio</h2><p>Entradas brutas y salidas (gastos más devoluciones) de los últimos seis meses.</p><div className={styles.legend}><span>Entradas</span><span>Salidas</span></div><div className={styles.trend}>{current.trend.map(x=><div key={x.month} className={styles.trendRow}><strong>{x.month}</strong><div><div className={styles.barTrack}><div className={styles.inBar} style={{width:`${x.received_minor/maxBar*100}%`}}/></div><small>{money(x.received_minor)}</small><div className={styles.barTrack}><div className={styles.outBar} style={{width:`${(x.expenses_minor+x.refunded_minor)/maxBar*100}%`}}/></div><small>{money(x.expenses_minor+x.refunded_minor)}</small></div></div>)}</div></section>
 <section className={styles.section}><h2>¿En qué se fue el dinero?</h2><div className={styles.costs}><div>Gastos fijos<strong>{money(totals.fixed_minor)}</strong></div><div>Gastos de eventos<strong>{money(totals.direct_minor)}</strong></div><div>Otros gastos<strong>{money(totals.other_minor)}</strong></div></div></section>
 <details className={styles.section}><summary>Planificación avanzada</summary><BreakEven key={currency+month} currency={currency} fixed={totals.fixed_minor}/></details>
 </>}
 {tab==="accounts"&&<section className={styles.section}><div className={styles.sectionHead}><div><h2>Contratos y saldos</h2><p>Los contratos vienen de cotizaciones aceptadas. El saldo refleja movimientos vigentes.</p></div>{canWrite&&<button type="button" onClick={()=>open({kind:"account"})}>Registrar contrato anterior</button>}</div><AccountDirectory context={context} currency={currency} revision={revision}>{a=>canWrite&&<div className={styles.rowActions}><button type="button" disabled={!a.pending_minor} onClick={()=>open({kind:"receipt",account:a,collection:"advance"})}>Registrar adelanto</button><button type="button" disabled={!a.pending_minor} onClick={()=>open({kind:"receipt",account:a,collection:"payment"})}>Registrar abono</button><button type="button" disabled={!a.pending_minor} onClick={()=>open({kind:"receipt",account:a,collection:"balance"})}>Cobrar saldo</button><button type="button" onClick={()=>open({kind:"expense",account:a})}>Registrar gasto</button><button type="button" onClick={()=>open({kind:"voucher",account:a})}>Registrar comprobante</button><details><summary>Más acciones</summary><div className={styles.rowActions}><button type="button" onClick={()=>open({kind:"plan",account:a})}>Plan y solicitud documental</button><button type="button" onClick={()=>open({kind:"refund",account:a})}>Registrar devolución</button>{!a.quote_id&&<button type="button" onClick={()=>open({kind:"adjust",account:a})}>Corregir monto</button>}{!a.quote_id&&<button type="button" onClick={()=>open({kind:"link_client",account:a})}>{a.client_id?"Cambiar cliente asociado":"Vincular cliente del CRM"}</button>}</div></details></div>}</AccountDirectory></section>}
 {tab==="movements"&&<section className={styles.section}><h2>Cobros y gastos del mes</h2><p>Solo los movimientos vigentes afectan la caja. Las devoluciones son dinero que salió del cobro original.</p>{!current.movements.length?<div className={styles.empty}>No hay movimientos registrados en este periodo.</div>:<div className={styles.records}>{current.movements.map(m=><article className={styles.record} key={m.id}><div className={styles.recordHead}><div><strong>{movementLabels[m.kind]} · {m.description}</strong><small>{m.occurred_on} · {methodLabels[m.method]} {m.expense_class?`· ${expenseLabels[m.expense_class]}`:""}</small>{m.expense_category&&<small>{EXPENSE_CATEGORIES[m.expense_category]}</small>}{m.kind==="expense"&&<small>{m.purchase_review==="reviewed"?"Comprobante revisado":m.purchase_review==="needs_review"?"Comprobante requiere revisión":"Comprobante pendiente"}</small>}{m.reference&&<small>Ref. {m.reference}</small>}</div><div><strong className={m.kind==="receipt"?styles.positive:styles.negative}>{m.kind==="receipt"?"+":"−"}{money(m.amount_minor)}</strong><small>{m.status==="voided"?"Registro anulado":"Vigente"}</small></div></div>{m.void_reason&&<p>Motivo: {m.void_reason}</p>}{canWrite&&m.status==="posted"&&<div className={styles.rowActions}><button type="button" onClick={()=>open({kind:"voidMovement",movement:m})}>Anular registro</button>{m.kind==="expense"&&<button type="button" onClick={()=>open({kind:"purchase",movement:m})}>Comprobante de gasto</button>}{m.kind==="receipt"&&<button type="button" onClick={()=>open({kind:"voucher",movement:m,account:current.accounts.find(a=>a.id===m.account_id)})}>Registrar boleta de este cobro</button>}</div>}</article>)}</div>}<PageButtons offset={offsets.movementOffset} total={current.movements_count} onChange={v=>page("movementOffset",v)}/></section>}
 {tab==="vouchers"&&<section className={styles.section}><div className={styles.sectionHead}><div><h2>Boletas emitidas en SUNAT</h2><p>Registro interno. Emite, consulta o da de baja los comprobantes directamente en SUNAT. No sustituye el registro tributario oficial.</p></div><a href="https://www.sunat.gob.pe/" target="_blank" rel="noopener noreferrer">Abrir SUNAT</a></div>{!current.vouchers.length?<div className={styles.empty}>Aún no hay boletas registradas en este periodo.</div>:<div className={styles.records}>{current.vouchers.map(v=><article key={v.id} className={styles.record}><div className={styles.recordHead}><div><strong>{v.series}-{v.number}</strong><small>{v.issued_on} · {v.customer||"Sin nombre consignado"}</small><small>{v.description}</small></div><div><strong>{money(v.total_minor)}</strong><small>{v.status==="external_void"?"Baja informada":v.status==="corrected"?"Registro corregido":"Registrada"}</small></div></div><div className={styles.recordValues}><div>RUC emisor<strong>{v.issuer_ruc}</strong></div><div>IGV registrado<strong>{v.igv_minor===null?"No consignado":money(v.igv_minor)}</strong></div><div>Documento registrado<strong>{sourceLabels[v.source_kind]??"Referencia manual"}</strong></div><div>Descuento<strong>{v.discount_minor==null?"No consignado":money(v.discount_minor)}</strong></div><div>Vínculo<strong>{v.reconciliation_revision?"Ver conciliación":v.receipt_id?"Cobro relacionado":v.account_id?"Contrato relacionado":"Sin vincular"}</strong></div></div>{v.items?.length>0&&<details><summary>Ver detalle de servicios ({v.items.length})</summary>{v.items.map((item,i)=><p key={i}>{item.quantity} × {item.description} · Valor unitario: {money(item.unitMinor)} · Importe: {money(item.lineMinor)}</p>)}</details>}{v.correction_reason&&<p>Referencia: {v.correction_reason}</p>}{v.status!=="external_void"&&<div className={styles.rowActions}><a href={"/api/panel/finance/summary?id="+v.id+"&preview=1"} target="_blank" rel="noopener noreferrer">Ver resumen comercial</a>{canExport&&<a href={"/api/panel/finance/summary?id="+v.id}>Descargar resumen PDF</a>}</div>}{canWrite&&v.status!=="external_void"&&<div className={styles.rowActions}><button type="button" onClick={()=>open({kind:"allocate",voucher:v})}>Conciliar</button><button type="button" onClick={()=>open({kind:"correct",voucher:v})}>Corregir registro</button><button type="button" onClick={()=>open({kind:"voidVoucher",voucher:v})}>Registrar baja informada</button></div>}</article>)}</div>}<PageButtons offset={offsets.voucherOffset} total={current.vouchers_count} onChange={v=>page("voucherOffset",v)}/></section>}
 </>}
 </div>;
}
