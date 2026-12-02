"use client";

import {useState} from "react";
import {formatMoney,limaDate,parseMoney} from "../../lib/os/finance/operations";
import {DOCUMENT_LABELS,type ReceiptResults} from "../../lib/os/finance/workspace";
import {useRemoteList} from "./workspace-controls";
import styles from "./finance.module.css";

type Money = "PEN"|"USD";
type Allocation = {receiptId:string;amountMinor:number;label:string;status:string};
type Reconciliation = {
  revision:number;legacyReceipt:string|null;account:string|null;totalMinor:number;currency:Money;
  state:keyof typeof DOCUMENT_LABELS|null;status:string;allocations:Allocation[];
};
const noReconciliation:Reconciliation|null=null;
const noReceipts:ReceiptResults={receipts:[],total:0};
const decimal=(minor:number|null|undefined)=>minor==null?"":(minor/100).toFixed(2);

export function AllocationFields({voucherId,revision}:{voucherId:string;revision:number}){
  const [retry,setRetry]=useState(0);
  const {list,loading,error}=useRemoteList<Reconciliation|null>({action:"reconciliation",voucher:voucherId},noReconciliation,revision+retry);
  if(error)return <div className={styles.full} role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>Volver a consultar</button></div>;
  if(loading||!list)return <p className={styles.full} role="status">Consultando asignaciones…</p>;
  if(!list.account)return <p className={styles.full}>Vincula el comprobante a un contrato desde Corregir registro antes de asignar cobros.</p>;
  if(list.status==="external_void")return <p className={styles.full}>El comprobante tiene una baja informada. Sus vínculos se conservan en el historial.</p>;
  return <AllocationEditor key={list.revision} document={list} revision={revision}/>;
}

function AllocationEditor({document,revision}:{document:Reconciliation;revision:number}){
  const [rows,setRows]=useState(()=>document.allocations.map(entry=>({...entry,value:decimal(entry.amountMinor)})));
  const [query,setQuery]=useState("");
  const [offset,setOffset]=useState(0);
  const {list,error,loading}=useRemoteList({action:"receipts",account:document.account,q:query,offset},noReceipts,revision);
  const selected=new Set(rows.map(row=>row.receiptId));
  const available=list.receipts.filter(receipt=>!selected.has(receipt.id));
  const amount=rows.reduce((sum,row)=>{try{return sum+parseMoney(row.value);}catch{return sum;}},0);
  return <div className={styles.planFields+" "+styles.full}>
    <input type="hidden" name="reconciliationRevision" value={document.revision}/>
    <p>{document.state?DOCUMENT_LABELS[document.state]+". ":""}Total {formatMoney(document.totalMinor,document.currency)}. Asignado {formatMoney(amount,document.currency)}.</p>
    {document.legacyReceipt&&<p>Hay un vínculo anterior. Confirma los cobros y los importes que quieres conservar.</p>}
    <div className={styles.picker}>
      <label>Buscar cobros del contrato<input type="search" value={query} maxLength={100} onChange={e=>{setQuery(e.target.value);setOffset(0);}} placeholder="Fecha, referencia o concepto"/></label>
      <label>Añadir cobro<select value="" disabled={rows.length>=30||loading} onChange={e=>{
        const receipt=available.find(entry=>entry.id===e.target.value);
        if(receipt)setRows(current=>[...current,{receiptId:receipt.id,amountMinor:0,label:[receipt.occurred_on,receipt.reference,receipt.description].filter(Boolean).join(" · "),status:receipt.status,value:""}]);
      }}>
        <option value="">{loading?"Buscando…":"Selecciona un cobro"}</option>
        {available.map(receipt=><option key={receipt.id} value={receipt.id}>{receipt.occurred_on} · {formatMoney(receipt.amount_minor,document.currency)} · {receipt.reference||receipt.description}</option>)}
      </select></label>
      {error&&<p role="alert">{error}</p>}
      {list.total>20&&<div className={styles.pagination}>
        <button type="button" disabled={!offset} onClick={()=>setOffset(n=>n-20)}>Anteriores</button>
        <button type="button" disabled={offset+20>=list.total} onClick={()=>setOffset(n=>n+20)}>Siguientes</button>
      </div>}
    </div>
    {rows.map((row,index)=><fieldset className={styles.voucherLine} key={row.receiptId}>
      <legend>Cobro {index+1}</legend>
      <p>{row.label}{row.status==="voided"?" · Anulado. Quita este vínculo para seguir.":""}</p>
      <input type="hidden" name="allocationReceipt" value={row.receiptId}/>
      <label>Importe asignado ({document.currency})<input name="allocationAmount" required inputMode="decimal" value={row.value} onChange={e=>{
        setRows(current=>current.map(entry=>entry.receiptId===row.receiptId?{...entry,value:e.target.value}:entry));
      }}/></label>
      <button type="button" onClick={()=>setRows(current=>current.filter(entry=>entry.receiptId!==row.receiptId))}>Quitar cobro</button>
    </fieldset>)}
    <label>Motivo de la conciliación<textarea name="reason" required minLength={3} maxLength={240}/></label>
  </div>;
}

type Purchase = {
  supplier_name:string|null;type:string;series:string|null;number:string|null;issued_on:string|null;
  tax_id:string|null;source_documented_minor:number|null;review_status:string;private_reference:string|null;
  shared_document_expense_id:string|null;possible_duplicate:boolean;
};
type PurchaseMatch={expense_id:string;supplier_name:string|null;series:string;number:string;issued_on:string|null;documented_minor:number|null;currency:Money};
const emptyPurchase:{document:Purchase|null}={document:null};
const emptyMatches:{matches:PurchaseMatch[]}={matches:[]};
export function PurchaseFields({expense,revision,currency}:{expense:string;revision:number;currency:Money}){
  const [retry,setRetry]=useState(0);
  const {list,loading,error}=useRemoteList({action:"purchase",expense},emptyPurchase,revision+retry);
  if(error)return <div className={styles.full} role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>Volver a consultar</button></div>;
  if(loading)return <p className={styles.full} role="status">Consultando comprobante de gasto…</p>;
  return <PurchaseEditor key={expense} expense={expense} currency={currency} doc={list.document}/>;
}

function PurchaseEditor({doc,expense,currency}:{doc:Purchase|null;expense:string;currency:Money}){
  const [type,setType]=useState(doc?.type??"pending");
  const [tax,setTax]=useState(doc?.tax_id??"");
  const [series,setSeries]=useState(doc?.series??"");
  const [number,setNumber]=useState(doc?.number??"");
  const [shared,setShared]=useState(doc?.shared_document_expense_id??"");
  const [review,setReview]=useState(doc?.review_status??"pending");
  const completeIdentity=type!=="pending"&&Boolean(tax.trim()&&series.trim()&&number.trim());
  const {list,loading,error}=useRemoteList(completeIdentity?{action:"purchase_matches",expense,tax,type,series,number}:null,emptyMatches,0);
  const requiresFields=review==="reviewed"&&!shared;
  const requiresFiscal=requiresFields&&type!=="other"&&type!=="pending";
  const match=list.matches.find(row=>row.expense_id===shared);
  return <>
    <input type="hidden" name="purchaseReady" value="yes"/>
    <p className={styles.full}>El pago ya está registrado. Un mismo comprobante puede respaldar varios pagos.</p>
    <label>Proveedor o colaborador<input name="supplier" maxLength={160} defaultValue={doc?.supplier_name??""}/></label>
    <label>Tipo de comprobante<select name="purchaseType" value={type} onChange={e=>{setType(e.target.value);setShared("");if(e.target.value==="pending")setReview("pending");}}>
      <option value="pending">Pendiente</option><option value="invoice">Factura</option><option value="receipt">Boleta</option>
      <option value="honorarium">Recibo por honorarios</option><option value="other">Otro</option>
    </select></label>
    <label>Estado documental<select name="reviewStatus" value={shared?"pending":review} onChange={e=>setReview(e.target.value)} disabled={Boolean(shared)}>
      <option value="pending">Pendiente de revisar</option><option value="reviewed" disabled={type==="pending"}>Revisado</option><option value="needs_review">Requiere revisión</option>
    </select></label>
    {type!=="pending"&&<div className={styles.inlineTax+" "+styles.full}>
      <label>Identificación fiscal<input name="purchaseTaxId" required={requiresFiscal} maxLength={30} value={tax} onChange={e=>{setTax(e.target.value);setShared("");}}/></label>
      <label>Serie<input name="purchaseSeries" required={requiresFiscal} maxLength={20} value={series} onChange={e=>{setSeries(e.target.value);setShared("");}}/></label>
      <label>Número<input name="purchaseNumber" required={requiresFiscal} maxLength={30} value={number} onChange={e=>{setNumber(e.target.value);setShared("");}}/></label>
    </div>}
    {loading&&<p className={styles.full} role="status">Buscando coincidencias…</p>}
    {error&&<p className={styles.full} role="status">No se pudo consultar coincidencias. Se verificará al guardar.</p>}
    {(list.matches.length>0||shared||doc?.possible_duplicate)&&<div className={styles.picker+" "+styles.full}>
      <p role="status">Posible coincidencia. Si los pagos corresponden al mismo comprobante, reutilízalo para registrar su importe una sola vez.</p>
      <label>Comprobante existente<select name="sharedExpenseId" value={shared} onChange={e=>setShared(e.target.value)}>
        <option value="">Registrar un comprobante distinto</option>
        {shared&&!list.matches.some(row=>row.expense_id===shared)&&<option value={shared}>Comprobante vinculado</option>}
        {list.matches.map(row=><option key={row.expense_id} value={row.expense_id} disabled={row.currency!==currency}>
          {row.series}-{row.number} · {row.supplier_name??"Proveedor sin consignar"} · {row.issued_on??"Fecha sin consignar"} · {row.documented_minor===null?"Importe sin consignar":formatMoney(row.documented_minor,row.currency)}
        </option>)}
      </select></label>
      {shared&&<p>Este pago usará los datos del comprobante guardado{match?.documented_minor!=null?" por "+formatMoney(match.documented_minor,match.currency):""}.</p>}
      {shared&&shared!==doc?.shared_document_expense_id&&<label className={styles.checkboxLabel}>
        <input name="confirmShared" type="checkbox" value="yes" required/> Confirmo que el comprobante respalda este pago.
      </label>}
    </div>}
    {type!=="pending"&&!shared&&<>
      <label>Fecha de emisión<input name="purchaseDate" type="date" required={requiresFields} max={limaDate()} defaultValue={doc?.issued_on??""}/></label>
      <label>Importe documentado ({currency})<input name="purchaseAmount" required={requiresFields} inputMode="decimal" defaultValue={decimal(doc?.source_documented_minor)}/></label>
    </>}
    <details className={styles.full}><summary>Referencia privada</summary>
      <label>Referencia privada<input name="purchaseReference" maxLength={260} defaultValue={doc?.private_reference??""}/></label>
    </details>
  </>;
}

const emptyClients:{clients:{id:string;name:string}[];total:number}={clients:[],total:0};
const noMatch={possible:false};
export function HistoricalClientFields({currency,existing}:{currency:Money;existing?:{id:string;title:string;event_date:string|null;customer:string}}){
  const [query,setQuery]=useState("");
  const [offset,setOffset]=useState(0);
  const [client,setClient]=useState<{id:string;name:string}>();
  const [title,setTitle]=useState(existing?.title??"");
  const [event,setEvent]=useState(existing?.event_date??"");
  const {list,error,loading}=useRemoteList(query.trim().length>=2?{action:"clients",q:query,offset}:null,emptyClients,0);
  const matches=useRemoteList(client&&title.trim().length>=2?{action:"historical_matches",client:client.id,title,event:event||null,currency,exclude:existing?.id}:null,noMatch,0);
  return <>
    {existing&&<p className={styles.full}>{existing.title} · Cliente en el contrato: {existing.customer}.</p>}
    <div className={styles.picker+" "+styles.full}>
      <div className={styles.inlineTax}>
        <label>Buscar cliente existente<input type="search" value={query} maxLength={100} placeholder="Dos o más letras del nombre" onChange={e=>{setQuery(e.target.value);setOffset(0);}}/></label>
        <label>Cliente asociado<select name="clientId" required value={client?.id??""} onChange={e=>setClient(list.clients.find(row=>row.id===e.target.value))}>
          <option value="">Selecciona un cliente</option>
          {client&&!list.clients.some(row=>row.id===client.id)&&<option value={client.id}>{client.name}</option>}
          {list.clients.map(row=><option value={row.id} key={row.id}>{row.name}</option>)}
        </select></label>
      </div>
      <input type="hidden" name="customer" value={client?.name.slice(0,160)??""}/>
      {query.trim().length>=2&&<p role={error?"alert":"status"}>{error||(loading?"Buscando clientes…":list.total?list.total+" coincidencias":"Sin coincidencias. Puedes crear la ficha desde Clientes.")}</p>}
      {list.total>20&&<div className={styles.pagination}>
        <button type="button" disabled={!offset} onClick={()=>setOffset(n=>n-20)}>Anteriores</button>
        <button type="button" disabled={offset+20>=list.total} onClick={()=>setOffset(n=>n+20)}>Siguientes</button>
      </div>}
    </div>
    {!existing&&<>
      <label>Servicio o evento<input name="title" required maxLength={160} value={title} onChange={e=>setTitle(e.target.value)}/></label>
      <label>Fecha del evento (opcional)<input type="date" name="eventDate" value={event} onChange={e=>setEvent(e.target.value)}/></label>
    </>}
    {matches.list.possible&&<p className={styles.full} role="status">Hay un contrato con el mismo servicio o fecha para este cliente. Comprueba que sean contrataciones distintas antes de guardar.</p>}
    {matches.error&&<p className={styles.full} role="status">No se pudo comprobar si hay coincidencias. Puedes revisar la ficha del cliente.</p>}
    {existing&&<label className={styles.full+" "+styles.checkboxLabel}><input name="confirmClient" value="yes" required type="checkbox"/>
      Confirmo el vínculo con este cliente. El saldo y los movimientos del contrato se conservan.</label>}
  </>;
}
