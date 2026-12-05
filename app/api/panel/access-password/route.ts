import { z } from "zod";
import { getSupabaseAdmin } from "../../../lib/supabase-admin";
import { accessEmailDestination, isolatedAccessAuth } from "../../../lib/os/access-auth-provider";
import { readBoundedJson } from "../../../lib/os/bounded-json";
import { fingerprint, isTrustedOrigin, newRequestId } from "../../../lib/os/security";

export const runtime = "nodejs";
const form = z.object({ token: z.string().regex(/^[a-zA-Z0-9_-]{24,256}$/), password: z.string().min(12).max(200) });
const reply = (body: unknown, status = 200) => Response.json(body, {
  status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
});

export async function POST(request: Request) {
  const destination = accessEmailDestination();
  if (!destination) return reply({ error: "La activación no está configurada en este entorno." }, 503);
  if (!isTrustedOrigin({
    origin: request.headers.get("origin"), host: request.headers.get("host"), forwardedHost: request.headers.get("x-forwarded-host"),
  }) || request.headers.get("origin") !== new URL(destination).origin) {
    return reply({ error: "Enlace inválido para este entorno." }, 403);
  }
  const parsed = form.safeParse(await readBoundedJson(request, 3500).catch(() => null));
  if (!parsed.success) return reply({ error: "Revisa el enlace y usa una contraseña de al menos 12 caracteres." }, 422);
  const db = getSupabaseAdmin();
  const auth = isolatedAccessAuth();
  try {
    const result = await auth.auth.verifyOtp({ token_hash: parsed.data.token, type: "recovery" });
    const user = result.data.user;
    if (result.error || !user?.email || !result.data.session) {
      return reply({ error: "El enlace venció o ya se utilizó. Pide otro al responsable de Usuarios." }, 400);
    }
    const { data, error } = await db.from("crisdal_os_users").select("active,invitation_state")
      .eq("auth_user_id", user.id).eq("email", user.email.toLowerCase()).maybeSingle();
    if (error || (!data?.active && data?.invitation_state !== "pending")) {
      return reply({ error: "La cuenta requiere autorización del responsable de Usuarios." }, 403);
    }
    const updated = await auth.auth.updateUser({ password: parsed.data.password });
    if (updated.error) return reply({ error: "El proveedor rechazó el cambio. Pide un enlace nuevo y elige otra contraseña." }, 422);
    const completed = await db.rpc("crisdal_access_complete_password", {
      p_auth: user.id, p_email: user.email, p_request: newRequestId(),
      p_ip: fingerprint(request.headers.get("x-real-ip") || "panel:access-password"),
    });
    if (completed.error || completed.data !== true) {
      return reply({ error: "El acceso requiere revisión del responsable. Solicita un enlace nuevo." }, 409);
    }
    // Provider recovery never creates an OS login. The user signs in normally afterward.
    return reply({ ok: true });
  } catch {
    return reply({ error: "No se confirmó la activación. Solicita un enlace nuevo." }, 503);
  } finally {
    await auth.auth.signOut({ scope: "local" }).catch(() => undefined);
  }
}
