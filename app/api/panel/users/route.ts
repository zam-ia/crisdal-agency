import { z } from "zod";
import { authorizePanelApi } from "../../../lib/commercial/api-auth";
import { getSupabaseAdmin } from "../../../lib/supabase-admin";
import { readBoundedJson } from "../../../lib/os/bounded-json";
import { ROLE_CODES } from "../../../lib/os/capabilities";
import { createOsAuthRepository } from "../../../lib/os/auth-repository";
import { accessEmailDestination, confirmManagerPassword, provisionAccessIdentity, sendAccessEmail } from "../../../lib/os/access-auth-provider";
import { fingerprint, newRequestId } from "../../../lib/os/security";
import { directorySchema, hasValidAccess, USER_STATES, userAccessFields } from "../../../lib/os/user-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const filters = z.object({
  q: z.string().trim().max(100).default(""),
  role: z.enum(["", ...ROLE_CODES]).default(""), status: z.enum(["", ...USER_STATES]).default(""),
  offset: z.coerce.number().int().nonnegative().max(100000).default(0),
  history: z.uuid().optional(), before: z.string().regex(/^\d{1,18}$/).optional(),
});
const common = { requestId: z.uuid(), password: z.string().min(1).max(200), confirmed: z.literal(true) };
const target = { id: z.uuid(), revision: z.number().int().positive().max(2147483647) };
const mutation = z.discriminatedUnion("action", [
  z.object({ ...common, action: z.literal("create"), fields: userAccessFields }),
  z.object({ ...common, ...target, action: z.literal("edit"), fields: userAccessFields }),
  z.object({ ...common, ...target, action: z.enum(["send", "recovery", "cancel", "deactivate", "reactivate", "revoke"]) }),
]);
const errors: Record<string, [number, string]> = {
  forbidden: [403, "Tu perfil no autoriza este cambio."],
  duplicate: [409, "Ese correo ya está registrado."],
  stale: [409, "La ficha cambió. Recarga y revisa la versión actual."],
  state: [409, "La acción ya no corresponde al estado de la cuenta."],
  wait: [429, "Espera un minuto antes de reenviar el correo."],
  capabilities: [422, "Revisa el alcance y los permisos que dependen de otros."],
  invalid: [422, "Revisa los datos del usuario."],
};

export async function GET(request: Request) {
  const auth = await authorizePanelApi(request, "users.manage");
  if ("response" in auth) return auth.response;
  const query = filters.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return reply({ error: "Filtros inválidos." }, 422);
  const { q, role, status, offset, history, before } = query.data;
  const args = { p_actor: auth.session.userId, p_session: auth.session.sessionId };
  try {
    const db = getSupabaseAdmin();
    if (history) {
      if (!auth.session.capabilities.includes("audit.read")) return reply({ error: "Acceso a historial no autorizado." }, 403);
      const { data, error } = await db.rpc("crisdal_access_history", { ...args, p_target: history, p_before: before ?? null });
      if (error) throw error;
      return data === null ? reply({ error: "Ficha fuera de tu autoridad." }, 403) : reply({ history: data });
    }
    const { data, error } = await db.rpc("crisdal_access_directory", { ...args, p_query: q, p_role: role, p_status: status, p_offset: offset });
    if (error) throw error;
    if (data === null) return reply({ error: "Acceso no autorizado." }, 403);
    return reply({ ...directorySchema.parse(data), mailConfigured: Boolean(accessEmailDestination()) });
  } catch {
    return reply({ error: "El directorio no está disponible temporalmente." }, 503);
  }
}

export async function POST(request: Request) {
  const auth = await authorizePanelApi(request, "users.manage", true);
  if ("response" in auth) return auth.response;
  const parsed = mutation.safeParse(await readBoundedJson(request, 12000).catch(() => null));
  if (!parsed.success) return reply({ error: "Revisa los campos y confirma el cambio." }, 422);
  const input = parsed.data;
  if ("fields" in input && !hasValidAccess(input.fields)) return reply({ error: errors.capabilities[1] }, 422);
  const session = auth.session;
  const repository = createOsAuthRepository();
  const context = {
    ipHash: fingerprint(request.headers.get("x-real-ip") || "panel:users"),
    emailHash: fingerprint(session.email), userAgent: request.headers.get("user-agent") || "", requestId: newRequestId(),
  };
  const id = input.action === "create" ? input.requestId : input.id;
  const revision = input.action === "create" ? 0 : input.revision;
  const destination = accessEmailDestination();
  if ((input.action === "send" || input.action === "recovery") && !destination) {
    return reply({ error: "El correo de activación y recuperación aún requiere configuración." }, 503);
  }
  const db = getSupabaseAdmin();
  const write = async (action: string, values: unknown, expected: number, requestId = input.requestId) => {
    const { data, error } = await db.rpc("crisdal_access_user_write", {
      p_actor: session.userId, p_session: session.sessionId, p_target: id, p_request: requestId,
      p_revision: expected, p_action: action, p_values: values, p_ip: context.ipHash,
    });
    if (error || !data) throw new Error("Access database unavailable");
    return data;
  };
  try {
    const now = new Date();
    if (await repository.isLoginBlocked(context.emailHash, context.ipHash, now)) return reply({ error: "Demasiados intentos. Espera 15 minutos." }, 429);
    const verified = await confirmManagerPassword(session.authUserId, session.email, input.password);
    await repository.recordLoginAttempt(context, verified, now);
    if (!verified) {
      await repository.writeAudit({ actorUserId: session.userId, action: "access.confirmation_failed", entityType: "user_access", entityId: id, requestId: context.requestId, ipHash: context.ipHash });
      return reply({ error: "La contraseña de confirmación es incorrecta." }, 403);
    }
    const result = await write(input.action, "fields" in input ? input.fields : {}, revision);
    if (result.error) {
      const [status, message] = errors[result.error as string] || errors.invalid;
      return reply({ error: message }, status);
    }
    if (!destination || !["create", "send", "recovery"].includes(input.action)) {
      return reply({ id, mailState: result.mailState || "none" });
    }
    // The durable profile is already committed. A provider outage never activates it.
    const attemptId = newRequestId();
    const attempt = input.action === "create" ? await write("send", {}, result.revision, attemptId) : result;
    if (attempt.error) return reply({ id, mailState: "none" });
    const sendRequestId = input.action === "create" ? attemptId : input.requestId;
    let sent = false;
    try {
      const created = attempt.auth_id || await provisionAccessIdentity(id, attempt.email);
      // A successful provider insert links the pending profile transactionally under its own ID.
      if (created) sent = await sendAccessEmail(attempt.email, destination);
    } catch { /* Persist the failed delivery and keep the pending profile available for retry. */ }
    const recorded = await write("email_result", { ok: sent }, attempt.revision, sendRequestId);
    return reply({ id, mailState: recorded.error ? "uncertain" : recorded.mailState });
  } catch {
    return reply({ error: "No se confirmó la operación. Revisa la ficha antes de volver a intentarlo." }, 503);
  }
}
