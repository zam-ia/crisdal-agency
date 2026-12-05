import { requirePanelSession } from "../../lib/os/dal";
import { PanelShell } from "../../ui/os/panel-shell";
import { UsersDirectory } from "./users-directory";

export const metadata = { title: "Usuarios | Crisdal OS", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function UsersPage() {
  const session = await requirePanelSession("users.manage");
  return (
    <PanelShell session={session} currentPath="/panel/usuarios">
      <UsersDirectory owner={session.role === "owner"} capabilities={session.capabilities} />
    </PanelShell>
  );
}
