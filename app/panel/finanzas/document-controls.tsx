"use client";

import {useState} from "react";
import {formatMoney,limaDate,parseMoney} from "../../lib/os/finance/operations";
import {DOCUMENT_LABELS,type ReceiptResults,type WorkspaceAccount} from "../../lib/os/finance/workspace";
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
  tax_id:string|null;documented_minor:number|null;review_status:string;private_reference:string|null;
};
const emptyPurchase:{document:Purchase|null}={document:null};
export function PurchaseFields({expense,revision,currency}:{expense:string;revision:number;currency:Money}){
  const [retry,setRetry]=useState(0);
  const {list,loading,error}=useRemoteList({action:"purchase",expense},emptyPurchase,revision+retry);
  if(error)return <div className={styles.full} role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>Volver a consultar</button></div>;
  if(loading)return <p className={styles.full} role="status">Consultando comprobante de gasto…</p>;
  const doc=list.document;
  return <>
    <input type="hidden" name="purchaseReady" value="yes"/>
    <p className={styles.full}>El gasto ya está registrado. Guardar su comprobante conserva la salida de caja original.</p>
    <label>Proveedor o colaborador<input name="supplier" maxLength={160} defaultValue={doc?.supplier_name??""}/></label>
    <label>Tipo de comprobante<select name="purchaseType" defaultValue={doc?.type??"pending"}>
      <option value="pending">Pendiente</option><option value="invoice">Factura</option><option value="receipt">Boleta</option>
      <option value="honorarium">Recibo por honorarios</option><option value="other">Otro</option>
    </select></label>
    <label>Estado documental<select name="reviewStatus" defaultValue={doc?.review_status??"pending"}>
      <option value="pending">Pendiente de revisar</option><option value="reviewed">Revisado</option><option value="needs_review">Requiere revisión</option>
    </select></label>
    <label>Fecha de emisión<input name="purchaseDate" type="date" max={limaDate()} defaultValue={doc?.issued_on??""}/></label>
    <label>Importe documentado ({currency})<input name="purchaseAmount" inputMode="decimal" defaultValue={decimal(doc?.documented_minor)}/></label>
    <details className={styles.full}><summary>Identificación y referencia privada</summary>
      <div className={styles.inlineTax}>
        <label>Serie<input name="purchaseSeries" maxLength={20} defaultValue={doc?.series??""}/></label>
        <label>Número<input name="purchaseNumber" maxLength={30} defaultValue={doc?.number??""}/></label>
        <label>Identificación fiscal<input name="purchaseTaxId" maxLength={30} defaultValue={doc?.tax_id??""}/></label>
        <label>Referencia privada<input name="purchaseReference" maxLength={260} defaultValue={doc?.private_reference??""}/></label>
      </div>
    </details>
  </>;
}

const emptyClients:{clients:{id:string;name:string}[];total:number}={clients:[],total:0};
const noMatch={possible:false};
export function HistoricalClientFields({currency,existing}:{currency:Money;existing?:WorkspaceAccount}){
  const [query,setQuery]=useState("");
  const [offset,setOffset]=useState(0);
  const [client,setClient]=useState<{id:string;name:string}>();
  const [title,setTitle]=useState(existing?.title??"");
  const [event,setEvent]=useState(existing?.event_date??"");
  const {list,error,loading}=useRemoteList(query.trim().length>=2?{action:"clients",q:query,offset}:null,emptyClients,0);
  const matches=useRemoteList(client&&title.trim().length>=2?{action:"historical_matches",client:client.id,title,event:event||null,currency}:null,noMatch,0);
  return <>
    {existing&&<p className={styles.full}>Vincula {existing.title} ({existing.customer}) a una ficha existente. No se crea otro contrato ni se modifican importes, cobros o comprobantes.</p>}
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
    {existing?<><label className={styles.full}>Motivo de vinculación<textarea name="reason" required minLength={3} maxLength={240}/></label>
      <label className={styles.checkRow}><input type="checkbox" name="confirmAttach" value="yes" required/><span>Confirmo que esta ficha corresponde al contrato existente.</span></label></>:<>
      <label>Servicio o evento<input name="title" required maxLength={160} value={title} onChange={e=>setTitle(e.target.value)}/></label>
      <label>Fecha del evento (opcional)<input type="date" name="eventDate" value={event} onChange={e=>setEvent(e.target.value)}/></label>
    </>}
    {matches.list.possible&&<p className={styles.full} role="status">Hay un contrato con el mismo servicio o fecha para este cliente. Comprueba que sean contrataciones distintas antes de guardar.</p>}
    {matches.error&&<p className={styles.full} role="status">No se pudo comprobar si hay coincidencias. Puedes revisar la ficha del cliente.</p>}
  </>;
}
