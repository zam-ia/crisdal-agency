import {z} from "zod";
import {authorizePanelApi} from "../../../../lib/commercial/api-auth";
import {getSupabaseAdmin} from "../../../../lib/supabase-admin";
import {monthlyVouchers,monthlyMovements,monthlyPurchases,type PurchaseExportRow} from "../../../../lib/os/finance/monthly-export";
import type {FinanceVoucher,FinanceMovement} from "../../../../lib/os/finance/operations";
import {monthlyWorkbook,type MonthlyBook} from "../../../../lib/os/finance/monthly-workbook";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store"};
const filters=z.object({currency:z.enum(["PEN","USD"]),month:z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),kind:z.enum(["vouchers","movements","purchases","workbook"])});
export async function GET(request:Request){
 const auth=await authorizePanelApi(request,"finance.export");
 if("response" in auth)return auth.response;
 const input=filters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
 if(!input.success)return Response.json({error:"Periodo inválido."},{status:422,headers});
 const {month,currency,kind}=input.data;
 const fail=(error:string,status=503)=>Response.json({error},{status,headers});
 try{
  const db=getSupabaseAdmin();
  if(kind==="workbook"){
    const {data,error}=await db.rpc("crisdal_finance_monthly_book",{p_actor:auth.session.userId,p_currency:currency,p_month:month+"-01"});
    if(error||!data)return fail("No se pudo consultar el informe.");
    if(data.overflow===true)return fail("Una hoja supera el límite de 5000 registros. Usa los CSV por tipo de registro.",422);
    if(data.overflow!==false||!["movements","vouchers","purchases","accounts","reconciliation"].every(key=>Array.isArray(data[key])))return fail("El informe recibido no es válido.");
    const content=await monthlyWorkbook(data as MonthlyBook,month,currency);
    return new Response(new Uint8Array(content),{headers:{...headers,"Content-Type":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition":'attachment; filename="crisdal-finanzas-'+month+'-'+currency+'.xlsx"',"X-Content-Type-Options":"nosniff"}});
  }
  const {data,error}=await db.rpc("crisdal_finance_monthly_export",{
   p_actor:auth.session.userId,p_currency:currency,p_month:month+"-01",p_kind:kind,
  });
  if(error||!data)return fail("No se pudo consultar el registro.");
  if(data.overflow===true)return fail("El periodo supera el límite de 5000 registros por informe. Solicita una exportación administrativa.",422);
  if(data.overflow!==false||!Array.isArray(data.rows))return fail("El informe recibido no es válido.");
  const content=kind==="vouchers"?monthlyVouchers(data.rows as FinanceVoucher[])
    :kind==="purchases"?monthlyPurchases(data.rows as PurchaseExportRow[]):monthlyMovements(data.rows as FinanceMovement[]);
  return new Response(content,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="crisdal-'+kind+'-'+month+'-'+currency+'.csv"',"X-Content-Type-Options":"nosniff"}});
 }catch{return fail("No se pudo preparar el informe mensual. Reintenta.");}
}
