import {financeWritesEnabled} from "../../lib/os/finance/runtime";
import {requirePanelSession} from "../../lib/os/dal";
import {PanelShell} from "../../ui/os/panel-shell";
import {OperationsClient} from "../operaciones/operations-client";
export const metadata={title:"Cotizaciones | Crisdal OS",robots:{index:false,follow:false}};
export const dynamic="force-dynamic";
export default async function Page({ searchParams }: { searchParams: Promise<{ accion?: string }> }){
 const session=await requirePanelSession("quotes.read");
 const canWrite=session.capabilities.includes("quotes.manage");
 const startCreating=canWrite&&(await searchParams).accion==="nuevo";
 const canAccept=canWrite&&session.capabilities.includes("quotes.accept")&&session.capabilities.includes("finance.write")&&await financeWritesEnabled();
 return <PanelShell session={session} currentPath="/panel/cotizaciones"><OperationsClient key={String(startCreating)} startCreating={startCreating} view="quotes" canWrite={canWrite} canReadPackages={session.capabilities.includes("packages.read")} canAccept={canAccept}/></PanelShell>;
}
