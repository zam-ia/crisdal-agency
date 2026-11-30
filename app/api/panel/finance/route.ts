import {JsonBodyError,readBoundedJson} from "../../../lib/os/bounded-json";
import { z } from "zod";
import { authorizePanelApi } from "../../../lib/commercial/api-auth";
import { getSupabaseAdmin } from "../../../lib/supabase-admin";
import { fingerprint } from "../../../lib/os/security";
import { getFinanceIssuer } from "../../../lib/os/finance/issuer";
import { FINANCE_READ_ONLY_MESSAGE } from "../../../lib/os/finance/runtime";
import { expenseOptions, isExpenseCategory } from "../../../lib/os/finance/expense-categories";
import { DOCUMENT_PREFERENCES, installmentSchema } from "../../../lib/os/finance/workspace";
import { CURRENCIES, EXPENSE_CLASSES, FINANCE_LIMIT, PAYMENT_METHODS, limaDate, normalizeVoucher, VOUCHER_SOURCES, validateVoucherDetail } from "../../../lib/os/finance/operations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const HEADERS = { "Cache-Control": "no-store" };
const uuid = z.string().uuid();
const optionalId = uuid.nullable().optional();
const amount = z.number().int().positive().max(FINANCE_LIMIT);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(v => {
  const d = new Date(v+"T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0,10)===v;
}, "Fecha inválida");
const date = day.refine(v=>v<=limaDate(),"No se permite una fecha futura");
const reason = z.string().trim().min(3).max(240);
const base = { requestId: uuid };
const issuerRuc = z.string().regex(/^\d{11}$/);
const optionalMinor=z.number().int().nonnegative().max(FINANCE_LIMIT).nullable();
const taxBases=z.object({taxed:optionalMinor,exempt:optionalMinor,unaffected:optionalMinor});
const voucher = {
  accountId: optionalId, receiptId: optionalId, issuerRuc:issuerRuc.optional(),
  series:z.string().min(1).max(8), number:z.string().min(1).max(16),
  date, currency:z.enum(CURRENCIES), amountMinor:amount,
  igvMinor:z.number().int().nonnegative().max(FINANCE_LIMIT).nullable().optional(),
  discountMinor:z.number().int().nonnegative().max(FINANCE_LIMIT).nullable().optional(),
  taxBases:taxBases.optional(),
  sourceKind:z.enum(VOUCHER_SOURCES).default("manual_reference"),
  importIssuerRuc:issuerRuc.optional(),
  items:z.array(z.object({quantity:z.number().int().min(1).max(10000),description:z.string().trim().min(1).max(240),unitMinor:z.number().int().nonnegative().max(FINANCE_LIMIT),lineMinor:z.number().int().nonnegative().max(FINANCE_LIMIT)})).max(20).default([]),
  customer:z.string().trim().max(160),
  documentType:z.enum(["DNI","RUC","CE","PASSPORT","OTHER"]).nullable().optional(),
  documentNumber:z.string().trim().min(1).max(30).nullable().optional(),
  description:z.string().trim().min(1).max(240),
};
const inputSchema=z.discriminatedUnion("action",[
  z.object({...base,action:z.literal("receipt_with_voucher"),receipt:z.object({kind:z.literal("receipt"),accountId:uuid,currency:z.enum(CURRENCIES),amountMinor:amount,date,method:z.enum(PAYMENT_METHODS),expenseClass:z.null().optional(),description:z.string().trim().min(1).max(240),reference:z.string().trim().max(160).nullable().optional()}),voucher:z.object(voucher).omit({accountId:true,receiptId:true,currency:true})}),
  z.object({...base,action:z.literal("payment_plan"),accountId:uuid,preference:z.enum(DOCUMENT_PREFERENCES),installments:z.array(installmentSchema).max(12)}),
  z.object({...base,action:z.literal("account"),title:z.string().trim().min(1).max(160),customer:z.string().trim().min(1).max(160),clientId:uuid.optional(),date,eventDate:day.nullable().optional(),currency:z.enum(CURRENCIES),amountMinor:amount,reference:z.string().trim().max(160).nullable().optional()}),
  z.object({...base,action:z.literal("adjust_account"),accountId:uuid,amountMinor:amount,reason,invalidatePlan:z.literal(true).optional()}),
  z.object({...base,action:z.literal("associate_client"),accountId:uuid,clientId:uuid,previousClientId:uuid.nullable(),confirmed:z.literal(true)}),
  z.object({...base,action:z.literal("movement"),kind:z.enum(["receipt","refund","expense"]),accountId:optionalId,currency:z.enum(CURRENCIES),amountMinor:amount,date,method:z.enum(PAYMENT_METHODS),expenseClass:z.enum(EXPENSE_CLASSES).nullable().optional(),expenseCategory:z.string().refine(isExpenseCategory).optional(),description:z.string().trim().min(1).max(240),reference:z.string().trim().max(160).nullable().optional()}),
  z.object({...base,action:z.literal("void_movement"),id:uuid,reason}),
  z.object({...base,action:z.literal("voucher"),...voucher}),
  z.object({...base,action:z.literal("correct_voucher"),id:uuid,reason,...voucher,issuerRuc}),
  z.object({...base,action:z.literal("external_void_voucher"),id:uuid,reason}),
  z.object({...base,action:z.literal("save_allocations"),voucherId:uuid,revision:z.number().int().min(0).max(2147483646),reason,
    allocations:z.array(z.object({receiptId:uuid,amountMinor:amount})).max(30)}),
  z.object({...base,action:z.literal("save_purchase"),expenseId:uuid,
    supplier:z.string().trim().max(160).nullable(),documentType:z.enum(["pending","invoice","receipt","honorarium","other"]),
    series:z.string().trim().max(20).nullable(),number:z.string().trim().max(30).nullable(),
    date:date.nullable(),taxId:z.string().trim().regex(/^[a-zA-Z0-9. -]{3,30}$/).nullable(),amountMinor:optionalMinor,
    reviewStatus:z.enum(["pending","reviewed","needs_review"]),privateReference:z.string().trim().max(260).nullable(),
    sharedExpenseId:uuid.nullable().optional(),confirmShared:z.literal(true).optional(),
  }),
]);
const filters=z.object({
  currency:z.enum(CURRENCIES), month:z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),
  accountOffset:z.coerce.number().int().min(0).max(1000000),
  movementOffset:z.coerce.number().int().min(0).max(1000000),
  voucherOffset:z.coerce.number().int().min(0).max(1000000),
});
function responseError(error:string,status:number) { return Response.json({error},{status,headers:HEADERS}); }
function numericIntegrity(value:unknown):boolean {
  if (typeof value==="number") return Number.isSafeInteger(value);
  if (Array.isArray(value)) return value.every(numericIntegrity);
  if (value && typeof value==="object") return Object.values(value).every(numericIntegrity);
  return true;
}
const periodShape=z.object({
  month:z.string(),
  received_minor:z.number().int(),refunded_minor:z.number().int(),expenses_minor:z.number().int(),
  fixed_minor:z.number().int(),direct_minor:z.number().int(),other_minor:z.number().int(),
  documented_minor:z.number().int(),voucher_count:z.number().int(),
});
const snapshotShape=z.object({
  totals:periodShape,trend:z.array(periodShape),
  open_balance_minor:z.number().int(),accounts_count:z.number().int(),
  movements_count:z.number().int(),vouchers_count:z.number().int(),
  accounts:z.array(z.unknown()),movements:z.array(z.unknown()),vouchers:z.array(z.unknown()),
});
const errorMessages:Record<string,string>={
  FINANCE_BALANCE:"El cambio dejaría un saldo inválido. Revisa cobros y devoluciones.",
  FINANCE_QUOTE_LOCKED:"El importe de una cotización aceptada se conserva en su contrato.",
  FINANCE_CURRENCY:"La moneda debe coincidir con la del evento.",
  FINANCE_ACCOUNT_REQUIRED:"Selecciona una cuenta por cobrar.",
  FINANCE_VOID:"El registro ya está anulado o falta una explicación.",
  FINANCE_VOUCHER_DETAIL:"Revisa el detalle del comprobante.",
  FINANCE_VOUCHER_LINK:"El pago seleccionado no corresponde a este evento o no está vigente.",
  FINANCE_VOUCHER_CORRECTION:"No se puede corregir ese registro. Revisa su estado y motivo.",
  FINANCE_IDEMPOTENCY:"Esta operación ya fue utilizada con otros datos. Revisa antes de repetirla.",
  FINANCE_FUTURE:"La fecha del movimiento no puede estar en el futuro.",
  FINANCE_VOUCHER_PAYLOAD:"Revisa los datos del cobro y su boleta.",
  FINANCE_PLAN:"Revisa que las cuotas sumen el importe contratado.",
  FINANCE_PLAN_CONFIRMATION:"El contrato tiene cuotas acordadas. Confirma que quieres retirarlas del calendario y vuelve a guardar.",
  FINANCE_DUPLICATE_BANK_RECEIPT:"Ya existe un cobro vigente con la misma cuenta, medio, referencia, fecha e importe. Revisa el movimiento guardado.",
  FINANCE_RECONCILIATION_DATA:"Revisa las asignaciones. Cada cobro debe aparecer una sola vez y tener un importe positivo.",
  FINANCE_RECONCILIATION_LIMIT:"El importe asignado supera lo disponible en el cobro o el comprobante.",
  FINANCE_RECONCILIATION_STALE:"El comprobante cambió mientras lo editabas. Actualiza la conciliación.",
  FINANCE_RECONCILIATION_LEGACY:"Otro comprobante tiene un vínculo histórico con este cobro. Revísalo antes de asignar importes.",
  FINANCE_RECONCILIATION_CONFLICT:"Revisa las asignaciones vigentes desde Conciliar antes de modificar el vínculo, moneda o total.",
  FINANCE_PURCHASE_EXPENSE:"El movimiento ya no es un gasto vigente.",
  FINANCE_PURCHASE_FIELDS:"Para marcar el comprobante como revisado, completa la fecha, el importe y la identificación del documento. Si está pendiente, deja vacíos los datos de emisión.",
  FINANCE_PURCHASE_DUPLICATE:"Ya existe un comprobante con la misma identificación. Comprueba la coincidencia y vincula el pago al documento existente si corresponde.",
  FINANCE_PURCHASE_SHARED:"El comprobante respalda otros pagos. Quita esos vínculos antes de cambiar su identificación.",
  FINANCE_PURCHASE_LINK:"Revisa la identidad y moneda del comprobante existente y confirma el vínculo.",
  FINANCE_CLIENT_STALE:"El cliente asociado cambió. Actualiza el contrato para revisar el vínculo vigente.",
  FINANCE_CLIENT_MISSING:"Selecciona un cliente vigente del CRM.",
  FINANCE_CLIENT_CONFIRMATION:"Confirma el vínculo del contrato con el cliente seleccionado.",
  FINANCE_RECEIVER_DOCUMENT:"Revisa el tipo y número de documento del receptor.",
  FINANCE_EXPENSE_CATEGORY:"La categoría debe corresponder al destino del gasto.",
};
function validVoucherDocument({documentType,documentNumber}:Pick<z.infer<z.ZodObject<typeof voucher>>,"documentType"|"documentNumber">) {
  if (Boolean(documentType)!==Boolean(documentNumber)) return false;
  if (documentType==="DNI") return /^\d{8}$/.test(documentNumber??"");
  if (documentType==="RUC") return /^\d{11}$/.test(documentNumber??"");
  return true;
}
function isImportedVoucher(sourceKind: (typeof VOUCHER_SOURCES)[number]) {
  return sourceKind==="sunat_pdf"||sourceKind==="sunat_xml";
}
export async function GET(request:Request) {
  const auth=await authorizePanelApi(request,"finance.read");
  if("response" in auth)return auth.response;
  const params=new URL(request.url).searchParams;
  const parsed=filters.safeParse({currency:params.get("currency")||"PEN",month:params.get("month")||limaDate().slice(0,7),accountOffset:params.get("accountOffset")||0,movementOffset:params.get("movementOffset")||0,voucherOffset:params.get("voucherOffset")||0});
  if(!parsed.success)return responseError("Periodo o filtro inválido.",422);
  try {
    const f=parsed.data;
    const {data,error}=await getSupabaseAdmin().rpc("crisdal_finance_snapshot",{p_actor:auth.session.userId,p_currency:f.currency,p_month:f.month+"-01",p_account_offset:f.accountOffset,p_movement_offset:f.movementOffset,p_voucher_offset:f.voucherOffset});
    if(error||!snapshotShape.safeParse(data).success||!numericIntegrity(data))return responseError("Finanzas no está disponible. Verifica la activación y los permisos.",503);
    return Response.json(data,{headers:HEADERS});
  }catch{return responseError("Finanzas no está disponible.",503);}
}
export async function POST(request:Request) {
  const auth=await authorizePanelApi(request,"finance.write",true);
  if("response" in auth)return auth.response;
  let body:unknown;
  try{body=await readBoundedJson(request,24000);}catch(error){return responseError(error instanceof JsonBodyError?error.message:"Solicitud inválida.",error instanceof JsonBodyError?error.status:400);}
  const parsed=inputSchema.safeParse(body);
  if(!parsed.success)return responseError("Revisa los datos: importe, fecha, identificadores y campos obligatorios.",422);
  const {requestId,action,...payload}=parsed.data;
  let normalized:Record<string,unknown>={...payload};
  if(parsed.data.action==="movement"){
    const x=parsed.data;
    if(x.kind==="expense"){
      if(!x.expenseClass||(x.expenseClass==="direct")!==Boolean(x.accountId))return responseError("Un gasto directo necesita un evento; un gasto general no debe asignarse a un evento.",422);
      if(x.expenseCategory&&(!isExpenseCategory(x.expenseCategory)||!expenseOptions[x.expenseClass].includes(x.expenseCategory)))return responseError(errorMessages.FINANCE_EXPENSE_CATEGORY,422);
    }else if(!x.accountId||x.expenseClass||x.expenseCategory)return responseError("Selecciona el evento del cobro o devolución.",422);
  }
  if(parsed.data.action==="voucher"||parsed.data.action==="correct_voucher"){
    const x=parsed.data;
    const config=getFinanceIssuer();
    if(x.action==="voucher"&&config.invalid)return responseError("Verifica la configuración del RUC emisor.",422);
    const resolvedIssuer=x.action==="correct_voucher"?x.issuerRuc:config.ruc??x.issuerRuc;
    if(!resolvedIssuer)return responseError("Escribe el RUC del emisor de 11 dígitos.",422);
    if(x.action==="voucher"&&isImportedVoucher(x.sourceKind)&&x.importIssuerRuc!==resolvedIssuer)return responseError("El emisor de la importación requiere revisión.",422);
    delete normalized.importIssuerRuc;
    try{normalized={...normalized,issuerRuc:resolvedIssuer,...normalizeVoucher(x.series,x.number),items:validateVoucherDetail(x.items,x.discountMinor??null)};}catch{return responseError("Revisa serie, correlativo y detalle de la boleta.",422);}
    if((x.igvMinor??0)>x.amountMinor||(x.action==="voucher"?!validVoucherDocument(x):Boolean(x.documentType)!==Boolean(x.documentNumber))||(x.receiptId&&!x.accountId))return responseError("Revisa el IGV, identificación del cliente y vínculo del pago.",422);
  }
  if(parsed.data.action==="receipt_with_voucher"){
    const {receipt,voucher:v}=parsed.data;
    const config=getFinanceIssuer();
    if(config.invalid)return responseError("Verifica la configuración del RUC emisor.",422);
    const resolvedIssuer=config.ruc??v.issuerRuc;
    if(!resolvedIssuer)return responseError("Escribe el RUC del emisor de 11 dígitos.",422);
    if(isImportedVoucher(v.sourceKind)&&v.importIssuerRuc!==resolvedIssuer)return responseError("El emisor de la importación requiere revisión.",422);
    if((v.igvMinor??0)>v.amountMinor||!validVoucherDocument(v))return responseError("Revisa IGV y documento del cliente.",422);
    const {importIssuerRuc, ...voucherInput} = v;
    void importIssuerRuc;
    try{normalized={receipt,voucher:{...voucherInput,issuerRuc:resolvedIssuer,...normalizeVoucher(v.series,v.number),items:validateVoucherDetail(v.items,v.discountMinor??null),sourceKind:isImportedVoucher(v.sourceKind)?v.sourceKind:"sunat_original"}};}catch{return responseError("Revisa los datos del comprobante.",422);}
  }
  try{
    const db=getSupabaseAdmin(),ip=fingerprint(request.headers.get("x-real-ip")||"finance:unknown");
    const {data,error}=parsed.data.action==="payment_plan"
      ?await db.rpc("crisdal_finance_save_plan",{p_actor:auth.session.userId,p_request:requestId,p_account:parsed.data.accountId,p_preference:parsed.data.preference,p_installments:parsed.data.installments,p_ip_hash:ip})
      :action==="adjust_account"
      ?await db.rpc("crisdal_finance_adjust_historical",{p_actor:auth.session.userId,p_request:requestId,p_payload:normalized,p_ip_hash:ip})
      :action==="associate_client"
      ?await db.rpc("crisdal_finance_associate_client",{p_actor:auth.session.userId,p_request:requestId,p_payload:normalized,p_ip_hash:ip})
      :action==="receipt_with_voucher"
      ?await db.rpc("crisdal_finance_receipt_with_voucher",{p_actor:auth.session.userId,p_request:requestId,p_receipt:normalized.receipt,p_voucher:normalized.voucher,p_ip_hash:ip})
      :action==="voucher"||action==="correct_voucher"
      ?await db.rpc("crisdal_finance_voucher_write",{p_actor:auth.session.userId,p_request:requestId,p_action:action,p_payload:normalized,p_ip_hash:ip})
      :(parsed.data.action==="account"&&parsed.data.clientId)||action==="save_allocations"||action==="save_purchase"
      ?await db.rpc(action==="account"?"crisdal_finance_link_historical":action==="save_allocations"?"crisdal_finance_save_allocations":"crisdal_finance_save_purchase",
        {p_actor:auth.session.userId,p_request:requestId,p_payload:normalized,p_ip_hash:ip})
      :parsed.data.action==="movement"&&parsed.data.kind==="expense"&&parsed.data.expenseCategory
      ?await db.rpc("crisdal_finance_write_expense",{p_actor:auth.session.userId,p_request:requestId,p_payload:normalized,p_ip_hash:ip})
      :await db.rpc("crisdal_finance_write",{p_actor:auth.session.userId,p_request:requestId,p_action:action,p_payload:normalized,p_ip_hash:ip});
    if(error){
      if(error.message==="FINANCE_READ_ONLY")return responseError(FINANCE_READ_ONLY_MESSAGE,423);
      if(error.code==="23505")return responseError("Ya existe ese comprobante o registro único.",409);
      if(error.message==="FINANCE_FORBIDDEN")return responseError("Permiso insuficiente.",403);
      if(errorMessages[error.message])return responseError(errorMessages[error.message],409);
      if(error.code==="23514"||error.code==="23503"||error.code==="22007"||error.code==="P0002")return responseError("El registro no cumple las condiciones o ya no existe.",422);
      return responseError("No se pudo confirmar la operación. Reintenta sin modificar los datos.",503);
    }
    if(typeof data!=="string")return responseError("No se confirmó la operación. Reintenta.",503);
    return Response.json({id:data,ok:true},{headers:HEADERS});
  }catch{return responseError("No se pudo confirmar la operación. Reintenta sin modificar los datos.",503);}
}
