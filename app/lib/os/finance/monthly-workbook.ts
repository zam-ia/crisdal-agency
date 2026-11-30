import writeXlsxFile,{type SheetData} from "write-excel-file/node";
import {movementRows,purchaseRows,voucherRows,type PurchaseExportRow} from "./monthly-export";
import type {FinanceMovement,FinanceVoucher} from "./operations";
import {DOCUMENT_LABELS} from "./workspace";

type AccountRow={id:string;title:string;customer:string;currency:string;total_minor:number;net_minor:number;pending_minor:number};
type ReconciliationRow={id:string;account_id:string|null;kind:string;currency:string;occurred_on:string;amount_minor:number;
  description:string;status:string;state:keyof typeof DOCUMENT_LABELS};
export type MonthlyBook={
  movements:FinanceMovement[];vouchers:FinanceVoucher[];purchases:PurchaseExportRow[];
  accounts:AccountRow[];reconciliation:ReconciliationRow[];
};
type Value=string|number|null|undefined;
function amount(minor:number){
  if(!Number.isSafeInteger(minor))throw new Error("Importe fuera de rango.");
  return minor/100;
}
function sheet(name:string,rows:Value[][]){
  const data:SheetData=rows.map((row,index)=>row.map(value=>{
    if(index===0)return {type:String,value:String(value??""),fontWeight:"bold",backgroundColor:"#24211D",color:"#FFF6DF"};
    if(typeof value==="number"){
      if(!Number.isFinite(value))throw new Error("Importe no válido.");
      return {type:Number,value,format:"#,##0.00"};
    }
    // Never use the Formula cell type or infer a number from strings such as DNI or correlativo.
    return value==null?null:{type:String,value:value.replace(/\p{Cc}/gu,character=>"\t\r\n".includes(character)?character:"")};
  }));
  return {sheet:name,data,stickyRowsCount:1,columns:rows[0].map(value=>({width:Math.max(18,String(value).length+2)}))};
}

export async function monthlyWorkbook(data:MonthlyBook,month:string,currency:string){
  return writeXlsxFile([
    sheet("Criterios",[["Periodo","Moneda","Criterio"],[month,currency,"Importes en unidades de la moneda indicada."],
      [month,currency,"Por cobrar actual refleja el saldo al momento de consultar."],
      [month,currency,"Conciliación refleja el estado documental actual de registros del periodo."],
      [month,currency,"Compras: no sumar importes documentados con identidad repetida sin revisar; la alerta compara solo las filas de este informe."]]),
    sheet("Ingresos y devoluciones",movementRows(data.movements.filter(row=>row.kind!=="expense"))),
    sheet("Gastos",movementRows(data.movements.filter(row=>row.kind==="expense"))),
    sheet("Comprobantes de venta",voucherRows(data.vouchers)),
    sheet("Comprobantes de compra",purchaseRows(data.purchases)),
    sheet("Por cobrar actual",[["ID contrato","Servicio","Cliente","Moneda","Contratado","Cobrado neto","Saldo actual"],
      ...data.accounts.map(row=>[row.id,row.title,row.customer,row.currency,amount(row.total_minor),amount(row.net_minor),amount(row.pending_minor)])]),
    sheet("Conciliación",[["ID registro","ID contrato","Fecha","Tipo","Moneda","Importe","Concepto","Estado interno","Estado documental"],
      ...data.reconciliation.map(row=>[row.id,row.account_id,row.occurred_on,row.kind,row.currency,amount(row.amount_minor),
        row.description,row.status,DOCUMENT_LABELS[row.state]])]),
  ]).toBuffer();
}
