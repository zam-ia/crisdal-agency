import { z } from "zod";
import { authorizePanelApi } from "../../../../lib/commercial/api-auth";
import { portfolioDraftInputSchema } from "../../../../lib/commercial/portfolio";
import { getSupabaseAdmin } from "../../../../lib/supabase-admin";
import { readBoundedJson } from "../../../../lib/os/bounded-json";
import { fingerprint } from "../../../../lib/os/security";

export const runtime = "nodejs";
const respond = (data: unknown, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const mutation = portfolioDraftInputSchema.pick({ slug: true, title: true, categoryId: true, description: true, serviceType: true }).extend({
  id: z.uuid(), requestId: z.uuid(), expected: z.iso.datetime({ offset: true }).nullable(),
});

export async function GET(request: Request) {
  const auth = await authorizePanelApi(request, "portfolio.drafts");
  if ("response" in auth) return auth.response;
  const offset = Number(new URL(request.url).searchParams.get("offset") ?? 0);
  if (!Number.isInteger(offset) || offset < 0 || offset > 30000) return respond({ error: "Página inválida." }, 422);
  const { data, error } = await getSupabaseAdmin().rpc("crisdal_access_portfolio_drafts", {
    p_actor: auth.session.userId, p_session: auth.session.sessionId, p_offset: offset,
  });
  if (error) return respond({ error: "No se pudo consultar el portafolio." }, 503);
  return data ? respond(data) : respond({ error: "Permiso insuficiente." }, 403);
}

export async function POST(request: Request) {
  const auth = await authorizePanelApi(request, "portfolio.drafts", true);
  if ("response" in auth) return auth.response;
  const parsed = mutation.safeParse(await readBoundedJson(request, 11000).catch(() => null));
  if (!parsed.success) return respond({ error: "Completa el título, código, categoría, servicio y descripción." }, 422);
  const { id, expected, requestId, ...fields } = parsed.data;
  const { data, error } = await getSupabaseAdmin().rpc("crisdal_access_save_portfolio_draft", {
    p_actor: auth.session.userId, p_session: auth.session.sessionId, p_id: id, p_expected: expected, p_request: requestId,
    p_values: fields, p_ip: fingerprint(request.headers.get("x-real-ip") || "portfolio:drafts"),
  });
  if (error?.code === "23505") return respond({ error: "Ese código de borrador ya está en uso." }, 409);
  if (error) return respond({ error: "No se confirmó el guardado." }, 503);
  if (data !== "ok") return respond({ error: "El borrador cambió o queda fuera de tu acceso." }, 409);
  return respond({ ok: true });
}
