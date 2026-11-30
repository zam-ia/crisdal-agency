import "server-only";
import {getSupabaseAdmin} from "../../supabase-admin";

export const FINANCE_READ_ONLY_MESSAGE="Finanzas está en modo de solo lectura. Puedes consultar los registros y descargar informes.";

export async function financeWritesEnabled(){
  try{
    const {data,error}=await getSupabaseAdmin().from("crisdal_finance_runtime")
      .select("write_enabled").eq("singleton",true).maybeSingle();
    return !error&&data?.write_enabled===true;
  }catch{
    return false;
  }
}
