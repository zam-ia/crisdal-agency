import { EXPENSE_CATEGORIES } from "./expense-categories";
import type {FinanceMovement,FinanceVoucher} from "./operations";
import {encodeCsv} from "./export";
import {purchaseIdentity} from "./purchase-review";
const money=(n:number|null|undefined)=>{if(n==null)return null;if(!Number.isSafeInteger(n))throw new Error("Importe inválido.");return n/100;};
export function voucherRows(rows:readonly FinanceVoucher[]){
 return [["Fecha emisión","RUC emisor","Serie","Correlativo","Comprobante","Cliente / razón social","Tipo documento","Documento cliente","Moneda","Concepto","Importe total","IGV consignado","Descuento consignado","Estado interno","Fuente","Detalle de servicios transcrito","ID contrato","ID cobro previo","Motivo de corrección o baja","Base gravada","Base exonerada","Base inafecta","Asignaciones en céntimos"],...rows.map(v=>[v.issued_on,v.issuer_ruc,v.series,v.number,v.series+"-"+v.number,v.customer,v.document_type,v.document_number,v.currency,v.description,money(v.total_minor),money(v.igv_minor),money(v.discount_minor),v.status,v.source_kind,JSON.stringify(v.items??[]),v.account_id,v.receipt_id,v.correction_reason,money(v.taxed_minor),money(v.exempt_minor),money(v.unaffected_minor),JSON.stringify(v.allocation_rows??[])])];
}
export function monthlyVouchers(rows:readonly FinanceVoucher[]){return encodeCsv(voucherRows(rows));}
export function movementRows(rows:readonly FinanceMovement[]){
 return [["Fecha","Tipo","Moneda","Importe","Medio de pago","Clase de gasto","Concepto","Referencia","Estado interno","ID contrato","ID movimiento","Motivo de anulación","Categoría del gasto"],...rows.map(m=>[m.occurred_on,m.kind,m.currency,money(m.amount_minor),m.method,m.expense_class,m.description,m.reference,m.status,m.account_id,m.id,m.void_reason,m.expense_category?EXPENSE_CATEGORIES[m.expense_category]:null])];
}
export function monthlyMovements(rows:readonly FinanceMovement[]){return encodeCsv(movementRows(rows));}

export type PurchaseExportRow={expense_id:string;supplier_name:string|null;type:string;series:string|null;number:string|null;
  issued_on:string|null;tax_id:string|null;documented_minor:number|null;review_status:string;currency:string;
  occurred_on:string;paid_minor:number;movement_status:string};
export function purchaseRows(rows:readonly PurchaseExportRow[]){
  const keys=rows.map(d=>purchaseIdentity({documentType:d.type,taxId:d.tax_id,series:d.series,number:d.number}));
 const counts=new Map<string,number>();
 for(const key of keys)if(key)counts.set(key,(counts.get(key)??0)+1);
 return [["ID gasto","Proveedor","Tipo de comprobante","Serie","Número","Fecha de emisión","Identificación fiscal",
    "Moneda","Importe documentado","Estado documental","Fecha del gasto","Importe pagado","Estado del movimiento","Control de identidad en este informe"],
    ...rows.map((d,i)=>[d.expense_id,d.supplier_name,d.type,d.series,d.number,d.issued_on,d.tax_id,d.currency,
      money(d.documented_minor),d.review_status,d.occurred_on,money(d.paid_minor),d.movement_status,
      !keys[i]?"Identidad no comprobable":(counts.get(keys[i]!)??0)>1?"Identidad repetida: revisar antes de sumar":"Sin repetición detectada en este informe"])];
}
export function monthlyPurchases(rows:readonly PurchaseExportRow[]){return encodeCsv(purchaseRows(rows));}
