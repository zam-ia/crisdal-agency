import {financeWritesEnabled} from "../../lib/os/finance/runtime";
import {requirePanelSession} from "../../lib/os/dal";
import {PanelShell} from "../../ui/os/panel-shell";
import {OperationsClient} from "../operaciones/operations-client";
import {redirect} from "next/navigation";
import {z} from "zod";
import {AssignmentEditor, MyAssignedWork} from "./assigned-work";
import Link from "next/link";
import styles from "../usuarios/users.module.css";
export const metadata={title:"Producción | Crisdal OS",robots:{index:false,follow:false}};
export const dynamic="force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ equipo?: string; proyecto?: string }> }){
 const [session, query]=await Promise.all([requirePanelSession(),searchParams]);
 if(!session.capabilities.includes("projects.read")){
   if(!session.capabilities.includes("projects.assigned"))redirect("/panel?error=sin-permiso");
   return <PanelShell session={session} currentPath="/panel/produccion">
     <MyAssignedWork project={query.proyecto} canUpdate={session.capabilities.includes("projects.tasks.assigned")} />
   </PanelShell>;
 }
 if(query.equipo){
   if(!session.capabilities.includes("projects.write")||!z.uuid().safeParse(query.equipo).success)redirect("/panel?error=sin-permiso");
   return <PanelShell session={session} currentPath="/panel/produccion"><div className={styles.page}>
     <header className={styles.hero}><div><Link href="/panel/produccion">Volver a Producción</Link><h1>Asignar equipo</h1></div></header>
     <AssignmentEditor key={query.equipo} project={query.equipo}/>
   </div></PanelShell>;
 }
 return <PanelShell session={session} currentPath="/panel/produccion"><OperationsClient view="production" canWrite={session.capabilities.includes("projects.write")} canReadFinance={session.capabilities.includes("finance.read")} canAccept={session.capabilities.includes("finance.write")&&await financeWritesEnabled()}/></PanelShell>;
}
