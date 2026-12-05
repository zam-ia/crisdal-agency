import { z } from "zod";
import { authorizePanelApi } from "../../../lib/commercial/api-auth";
import { getSupabaseAdmin } from "../../../lib/supabase-admin";
import { readBoundedJson } from "../../../lib/os/bounded-json";
import { fingerprint } from "../../../lib/os/security";
import { ASSIGNMENT_ROLES, type AssignmentRole } from "../../../lib/os/assigned-work";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const reply = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const uuid = z.uuid();
const query = z.discriminatedUnion("view", [
  z.object({ view: z.literal("staff"), project: uuid }),
  z.object({ view: z.literal("mine"), project: uuid.optional(), offset: z.coerce.number().int().min(0).max(30000).default(0) }),
]);
const common = { requestId: uuid };
const assignment = { ...common, project: uuid, userId: uuid, revision: z.number().int().min(0).max(2147483647) };
const roles = Object.keys(ASSIGNMENT_ROLES) as [AssignmentRole, ...AssignmentRole[]];
const body = z.discriminatedUnion("action", [
  z.object({ ...assignment, action: z.literal("assign"), role: z.enum(roles), activityId: uuid.nullable(),
    location: z.string().trim().max(240), instructions: z.string().trim().max(1600) }),
  z.object({ ...assignment, action: z.literal("remove") }),
  z.object({ ...common, action: z.literal("task"), task: uuid, done: z.boolean() }),
]);

export async function GET(request: Request) {
  const parsed = query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return reply({ error: "Consulta inválida." }, 422);
  const input = parsed.data;
  const auth = await authorizePanelApi(request, input.view === "staff" ? "projects.write" : "projects.assigned");
  if ("response" in auth) return auth.response;
  const db = getSupabaseAdmin();
  const args = { p_actor: auth.session.userId, p_session: auth.session.sessionId, p_project: input.project ?? null };
  try {
    const { data, error } = input.view === "staff"
      ? await db.rpc("crisdal_access_project_staff", args)
      : await db.rpc("crisdal_access_my_projects", { ...args, p_offset: input.offset });
    if (error) throw error;
    if (data === null || (input.view === "mine" && input.project && !data.length)) return reply({ error: "Proyecto no disponible." }, 404);
    return reply(input.view === "staff" ? data : { projects: data });
  } catch { return reply({ error: "La información del proyecto no está disponible." }, 503); }
}

export async function POST(request: Request) {
  const parsed = body.safeParse(await readBoundedJson(request, 8500).catch(() => null));
  if (!parsed.success) return reply({ error: "Revisa la asignación." }, 422);
  const input = parsed.data;
  const auth = await authorizePanelApi(request, input.action === "task" ? "projects.tasks.assigned" : "projects.write", true);
  if ("response" in auth) return auth.response;
  const db = getSupabaseAdmin();
  const args = { p_actor: auth.session.userId, p_session: auth.session.sessionId, p_request: input.requestId,
    p_ip: fingerprint(request.headers.get("x-real-ip") || "panel:assignments") };
  try {
    const { data, error } = input.action === "task"
      ? await db.rpc("crisdal_access_task", { ...args, p_task: input.task, p_done: input.done })
      : await db.rpc("crisdal_access_assign_project", { ...args, p_project: input.project, p_user: input.userId,
        p_revision: input.revision, p_values: input.action === "remove" ? { remove: true } : {
          role: input.role, activityId: input.activityId, location: input.location, instructions: input.instructions,
        } });
    if (error) throw error;
    if (data === "stale") return reply({ error: "La asignación cambió. Actualiza la ficha." }, 409);
    if (data !== "ok" && data !== true) return reply({ error: "El trabajo no está disponible para esta acción." }, 404);
    return reply({ ok: true });
  } catch { return reply({ error: "No se confirmó el cambio. Actualiza la ficha y revisa el estado." }, 503); }
}
