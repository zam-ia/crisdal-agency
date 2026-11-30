import {z} from "zod";
import {authorizePanelApi} from "../../../../lib/commercial/api-auth";
import {getSupabaseAdmin} from "../../../../lib/supabase-admin";
import {monthlyVouchers,monthlyMovements} from "../../../../lib/os/finance/monthly-export";
import type {FinanceVoucher,FinanceMovement} from "../../../../lib/os/finance/operations";
export const runtime="nodejs";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"no-store"};
const filters=z.object({currency:z.enum(["PEN","USD"]),month:z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/),kind:z.enum(["vouchers","movements"])});
export async function GET(request:Request){
 const auth=await authorizePanelApi(request,"finance.read");
 if("response" in auth)return auth.response;
 const input=filters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
 if(!input.success)return Response.json({error:"Periodo inválido."},{status:422,headers});
 const {month,currency,kind}=input.data;
 const fail=(error:string,status=503)=>Response.json({error},{status,headers});
 try{
  const db=getSupabaseAdmin();
  const {data,error}=await db.rpc("crisdal_finance_monthly_export",{
   p_actor:auth.session.userId,p_currency:currency,p_month:month+"-01",p_kind:kind,
  });
  if(error||!data)return fail("No se pudo consultar el registro.");
  if(data.overflow===true)return fail("El periodo supera el límite de 5000 registros por informe. Solicita una exportación administrativa.",422);
  if(data.overflow!==false||!Array.isArray(data.rows))return fail("El informe recibido no es válido.");
  const rows=data.rows as (FinanceMovement|FinanceVoucher)[];
  const content=kind==="vouchers"?monthlyVouchers(rows as FinanceVoucher[]):monthlyMovements(rows as FinanceMovement[]);
  return new Response(content,{headers:{...headers,"Content-Type":"text/csv; charset=utf-8","Content-Disposition":'attachment; filename="crisdal-'+kind+'-'+month+'-'+currency+'.csv"',"X-Content-Type-Options":"nosniff"}});
 }catch{return fail("No se pudo preparar el informe mensual. Reintenta.");}
}
