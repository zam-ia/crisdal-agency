import { requirePanelSession } from "../../lib/os/dal";
import { PanelShell } from "../../ui/os/panel-shell";
import { PortfolioAdmin } from "./portfolio-admin";
import { PortfolioDrafts } from "./portfolio-drafts";
import { redirect } from "next/navigation";

export const metadata = { title: "Portafolio | Crisdal OS", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function PortfolioAdminPage({ searchParams }: { searchParams: Promise<{ accion?: string }> }) {
  const session = await requirePanelSession();
  if (!session.capabilities.includes("portfolio.manage")) {
    if (!session.capabilities.includes("portfolio.drafts")) redirect("/panel?error=sin-permiso");
    return <PanelShell session={session} currentPath="/panel/portafolio"><PortfolioDrafts /></PanelShell>;
  }
  const startCreating=(await searchParams).accion==="nuevo";
  return <PanelShell session={session} currentPath="/panel/portafolio"><PortfolioAdmin key={String(startCreating)} startCreating={startCreating} /></PanelShell>;
}
