import { createHash } from "node:crypto";
import { z } from "zod";
import { authorizePanelApi } from "../../../../lib/commercial/api-auth";
import { readBoundedJson } from "../../../../lib/os/bounded-json";
import { getFinanceIssuer } from "../../../../lib/os/finance/issuer";
import { CURRENCIES, normalizeVoucher } from "../../../../lib/os/finance/operations";
import { getSupabaseAdmin } from "../../../../lib/supabase-admin";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const id = z.uuid();
const query = z.string().trim().max(100).default("");
const offset = z.number().int().min(0).max(10000).default(0);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("accounts"), currency: z.enum(CURRENCIES).optional(), q: query, offset,
    account: id.optional(), client: id.optional(), project: id.optional() }),
  z.object({ action: z.literal("receipts"), account: id, q: query, offset }),
  z.object({ action: z.literal("overview"), currency: z.enum(CURRENCIES) }),
  z.object({ action: z.literal("request"), requestId: id, combined: z.boolean() }),
  z.object({ action: z.literal("document"), issuerRuc: z.string().regex(/^\d{11}$/), series: z.string().max(8).optional(), number: z.string().max(16).optional() }),
]);

const reply = (data: unknown, status = 200) => Response.json(data, { headers, status });
const unavailable = () => reply({ error: "No se pudo consultar Finanzas. Reintenta." }, 503);

export async function POST(request: Request) {
  const auth = await authorizePanelApi(request, "finance.read", true);
  if ("response" in auth) return auth.response;
  const valid = schema.safeParse(await readBoundedJson(request, 3000).catch(() => null));
  if (!valid.success) return reply({ error: "Revisa el filtro o la referencia." }, 422);
  const input = valid.data;
  const actor = auth.session.userId;
  try {
    const db = getSupabaseAdmin();
    if (input.action === "accounts") {
      const { data, error } = await db.rpc("crisdal_finance_find_accounts", {
        p_actor: actor, p_currency: input.currency ?? null, p_query: input.q, p_offset: input.offset,
        p_account: input.account ?? null, p_client: input.client ?? null, p_project: input.project ?? null,
      });
      return error || !data || !Array.isArray(data.accounts) ? unavailable() : reply(data);
    }
    if (input.action === "receipts") {
      const { data, error } = await db.rpc("crisdal_finance_find_receipts", {
        p_actor: actor, p_account: input.account, p_query: input.q, p_offset: input.offset,
      });
      return error || !data || !Array.isArray(data.receipts) ? unavailable() : reply(data);
    }
    if (input.action === "overview") {
      const {data,error}=await db.rpc("crisdal_finance_work_overview",{p_actor:actor,p_currency:input.currency});
      return error||!data?unavailable():reply(data);
    }
    if (!auth.session.capabilities.includes("finance.write")) return reply({ error: "Permiso insuficiente." }, 403);
    if (input.action === "request") {
      const requestId = input.requestId.toLowerCase();
      const derived = createHash("md5").update("crisdal:receipt+voucher:receipt:" + requestId).digest("hex");
      const compoundId = derived.replace(/^(........)(....)(....)(....)/, "$1-$2-$3-$4-");
      const { data, error } = await db.from("crisdal_finance_requests")
        .select("result_id").eq("actor_id", actor).eq("request_id", input.combined ? compoundId : requestId).maybeSingle();
      return error ? unavailable() : reply({ recorded: Boolean(data?.result_id) });
    }
    const issuer = getFinanceIssuer();
    if (issuer.invalid) return reply({ error: "Revisa la configuración del emisor." }, 422);
    if (issuer.ruc && issuer.ruc !== input.issuerRuc) return reply({ error: "El comprobante corresponde a otro emisor. Envíalo a revisión contable." }, 422);
    if (!input.series || !input.number) return reply({ existing: null });
    let normalized;
    try { normalized = normalizeVoucher(input.series, input.number); }
    catch { return reply({ error: "Revisa la serie y el correlativo." }, 422); }
    const { data, error } = await db.from("crisdal_finance_vouchers").select("id,issued_on,currency,account_id,receipt_id")
      .eq("issuer_ruc", input.issuerRuc).eq("series", normalized.series).eq("number", normalized.number).maybeSingle();
    return error ? unavailable() : reply({ existing: data });
  } catch { return unavailable(); }
}
