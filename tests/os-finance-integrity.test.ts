import assert from "node:assert/strict";
import test from "node:test";
import {financeRequestKey,parseRequestMarker} from "../app/lib/os/finance/request-marker";
import {parseSunatPdfText,pdfTextRows} from "../app/lib/os/finance/document-import";
import {readInlineVoucher} from "../app/lib/os/finance/inline-voucher";
import {monthlyPurchases} from "../app/lib/os/finance/monthly-export";
import {monthlyWorkbook} from "../app/lib/os/finance/monthly-workbook";
import {unzipSync} from "fflate";

test("request persistence stores only an opaque request ID and separate keys for each actor",()=>{
  const id="32200000-0000-4000-8000-000000000001";
  assert.deepEqual(parseRequestMarker(JSON.stringify({requestId:id,combined:true,amount:2500,document:"qa"})),{requestId:id,combined:true});
  assert.equal(parseRequestMarker('{"requestId":"invalid","combined":true}'),null);
  assert.equal(parseRequestMarker("["),null);
  assert.notEqual(financeRequestKey(id),financeRequestKey("another-actor"));
});

test("PDF position order and fiscal footer boundaries keep only the description",()=>{
  assert.deepEqual(pdfTextRows([{x:180,y:630,value:"500.00"},{x:40,y:710,value:"Moneda:"},
    {x:42,y:631,value:"1.00 UNIDAD Servicio"},{x:200,y:711,value:"SOLES"},{x:40,y:620,value:"cobertura"}]),
    ["Moneda: SOLES","1.00 UNIDAD Servicio 500.00","cobertura"]);
  const statement=[
    "BOLETA DE VENTA ELECTRÓNICA EB01-3","RUC: 10000000001","Fecha de emisión:","12/04/2025",
    "Moneda: SOLES","Cantidad Unidad","Descripción Valor Unitario Descuento Importe",
    "1.00 UNIDAD Cobertura audiovisual 525.00 25.00 500.00","y edición de ensayo",
    "Otros cargos: S/ 0.00","Otros tributos: S/ 0.00","Op. Gravada: S/ 500.00",
    "IGV: S/ 0.00","Total descuento: S/ 25.00","Total: S/ 500.00","Importe total: S/ 500.00",
  ].join("\n");
  const parsed=parseSunatPdfText(statement);
  assert.equal(parsed.description,"Cobertura audiovisual y edición de ensayo");
  assert.equal(parsed.date,"2025-04-12");
  assert.equal(parsed.amountMinor,50000);
  assert.equal(parsed.discountMinor,2500);
  assert.equal(parsed.igvMinor,0);
  assert.deepEqual(parsed.taxBases,{taxed:50000,exempt:null,unaffected:null});
});

test("tax bases preserve literal zero, and receiver legacy exceptions require an unchanged value",()=>{
  const data=new FormData();
  for(const [name,value] of Object.entries({inlineNumber:"EB01-3",inlineDate:"2025-04-12",inlineAmount:"500",
    inlineDescription:"QA",inlineTaxed:"500",inlineExempt:"0",inlineUnaffected:"",inlineDocumentType:"DNI",inlineDocument:"123"})){
    data.set(name,value);
  }
  assert.throws(()=>readInlineVoucher(data,true),/tipo y número/);
  const legacy={document_type:"DNI",document_number:"123"};
  const voucher=readInlineVoucher(data,true,legacy);
  assert.deepEqual(voucher.taxBases,{taxed:50000,exempt:0,unaffected:null});
  data.set("inlineDocument","124");
  assert.throws(()=>readInlineVoucher(data,true,legacy),/tipo y número/);
});

test("purchase CSV escapes formulas, preserves explicit zero and excludes private references",()=>{
  const csv=monthlyPurchases([{expense_id:"expense-qa",supplier_name:"=QA()",type:"invoice",series:"F001",number:"0001",
    issued_on:"2025-04-12",tax_id:"00000001",documented_minor:0,review_status:"reviewed",currency:"PEN",
    occurred_on:"2025-04-14",paid_minor:2500,movement_status:"posted"}]);
  assert.match(csv,/"'=QA\(\)"/);
  assert.match(csv,/"0001"/);
  assert.match(csv,/"PEN",0,"reviewed"/);
  assert.doesNotMatch(csv,/Referencia privada/);
});

test("workbook writes fiscal identifiers as text and never emits executable formulas",async()=>{
  const workbook=await monthlyWorkbook({movements:[],vouchers:[],accounts:[],reconciliation:[],purchases:[
    {expense_id:"expense-qa",supplier_name:"=QA()",type:"invoice",series:"F001",number:"0001",issued_on:"2025-04-12",
      tax_id:"00000001",documented_minor:0,review_status:"reviewed",currency:"PEN",occurred_on:"2025-04-14",
      paid_minor:2500,movement_status:"posted"},
  ]},"2025-04","PEN");
  const files=unzipSync(workbook);
  const decode=(name:string)=>new TextDecoder().decode(files[name]);
  assert.match(decode("xl/workbook.xml"),/Comprobantes de compra/);
  const text=decode("xl/sharedStrings.xml")+decode("xl/worksheets/sheet5.xml");
  assert.match(text,/>0001</);
  assert.match(text,/>00000001</);
  assert.match(text,/=QA\(\)/);
  assert.doesNotMatch(decode("xl/worksheets/sheet5.xml"),/<f[ >]/);
  assert.match(decode("xl/worksheets/sheet5.xml"),/<v>25<\/v>/);
});
