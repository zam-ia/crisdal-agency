import { requirePanelSession } from "../../lib/os/dal";
import { PanelShell } from "../../ui/os/panel-shell";
import { getFinanceIssuer } from "../../lib/os/finance/issuer";
import { financeWritesEnabled } from "../../lib/os/finance/runtime";
import { getSupabaseAdmin } from "../../lib/supabase-admin";
import { type FinanceContext, type WorkspaceAccount } from "../../lib/os/finance/workspace";
import { z } from "zod";
import { FinanceClient } from "./finance-client";
import { ExpenseOnly } from "./expense-only";
import { redirect } from "next/navigation";
export const metadata = { title:"Finanzas | Crisdal OS", robots:{index:false,follow:false} };
export const dynamic="force-dynamic";
const contextSchema = z.object({client:z.uuid().optional(),project:z.uuid().optional(),account:z.uuid().optional()});
export default async function FinancePage({ searchParams }: { searchParams: Promise<{ accion?: string; client?:string; project?:string; account?:string }> }){
 const session=await requirePanelSession();
 const params=await searchParams;
 const {accion}=params;
 const canRead=session.capabilities.includes("finance.read");
 const hasWritePermission=session.capabilities.includes("finance.write");
 const expenseOnly=session.capabilities.includes("finance.expense.record")&&!hasWritePermission;
 if(expenseOnly&&(!canRead||accion==="gasto"))return <PanelShell session={session} currentPath="/panel/finanzas">
   <ExpenseOnly actor={session.userId} writable={await financeWritesEnabled()}/>
 </PanelShell>;
 if(!canRead)redirect("/panel?error=sin-permiso");
 const parsed=contextSchema.safeParse(params);
 const context:FinanceContext|undefined=parsed.success&&(parsed.data.client||parsed.data.project||parsed.data.account)?parsed.data:undefined;
 let account:WorkspaceAccount|undefined;
 if(context){
   try{
     const {data}=await getSupabaseAdmin().rpc("crisdal_finance_find_accounts",{
       p_actor:session.userId,p_currency:null,p_query:"",p_account:context.account??null,
       p_client:context.client??null,p_project:context.project??null,p_offset:0,
     });
     if(data?.total===1)account=data.accounts[0];
   }catch{/* El panel muestra un error si no puede cargar la informacion financiera. */}
 }
 const initialAction=accion==="cobro"||accion==="adelanto"||accion==="abono"||accion==="saldo"?"receipt":accion==="gasto"?"expense":accion==="boleta"?"voucher":undefined;
 const initialCollection=accion==="abono"?"payment":accion==="saldo"?"balance":"advance";
 const mode=hasWritePermission?await financeWritesEnabled():true;
 return <PanelShell session={session} currentPath="/panel/finanzas"><FinanceClient key={JSON.stringify([accion,context])} actor={session.userId} initialAction={initialAction} initialCollection={initialCollection} initialCurrency={account?.currency} initialAccount={account} context={context} issuerConfigured={Boolean(getFinanceIssuer().ruc)} canWrite={hasWritePermission&&mode} canExport={session.capabilities.includes("finance.export")} readOnly={hasWritePermission&&!mode}/></PanelShell>;
}
