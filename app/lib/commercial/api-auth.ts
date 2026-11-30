import { getPanelSession } from "../os/dal";
import { sessionCan } from "../os/auth-service";
import type { Capability } from "../os/capabilities";
import { isTrustedOrigin } from "../os/security";
import { financeReadOnly, FINANCE_READ_ONLY_MESSAGE } from "../os/finance/write-mode";

export async function authorizePanelApi(request: Request, capability: Capability, mutating = false) {
  if (mutating && !isTrustedOrigin({
    origin: request.headers.get("origin"),
    host: request.headers.get("host"),
    forwardedHost: request.headers.get("x-forwarded-host"),
  })) return { response: Response.json({ error: "Origen no válido." }, { status: 403, headers: { "Cache-Control": "no-store" } }) } as const;
  const session = await getPanelSession();
  if (!session) return { response: Response.json({ error: "Sesión requerida." }, { status: 401, headers: { "Cache-Control": "no-store" } }) } as const;
  if (capability === "finance.write" && financeReadOnly(process.env.CRISDAL_FINANCE_READ_ONLY)) {
    return { response: Response.json({ error: FINANCE_READ_ONLY_MESSAGE }, { status: 403, headers: { "Cache-Control": "no-store" } }) } as const;
  }
  if (!sessionCan(session, capability)) return { response: Response.json({ error: "Permiso insuficiente." }, { status: 403, headers: { "Cache-Control": "no-store" } }) } as const;
  return { session } as const;
}
