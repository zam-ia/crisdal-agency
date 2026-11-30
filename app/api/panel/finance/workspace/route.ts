import { createHash } from "node:crypto";
import { z } from "zod";
import { authorizePanelApi } from "../../../../lib/commercial/api-auth";
import { readBoundedJson } from "../../../../lib/os/bounded-json";
import { getFinanceIssuer } from "../../../../lib/os/finance/issuer";
import { CURRENCIES, normalizeVoucher } from "../../../../lib/os/finance/operations";
import { getSupabaseAdmin } from "../../../../lib/supabase-admin";
import { fingerprint } from "../../../../lib/os/security";
import { financeWritesEnabled,FINANCE_READ_ONLY_MESSAGE } from "../../../../lib/os/finance/runtime";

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
  z.object({ action: z.literal("reconciliation"), voucher: id }),
  z.object({ action: z.literal("purchase"), expense: id }),
  z.object({ action: z.literal("purchase_matches"), expense:id,tax:z.string().trim().min(1).max(30),
    type:z.enum(["invoice","receipt","honorarium","other"]),series:z.string().trim().min(1).max(20),number:z.string().trim().min(1).max(30) }),
  z.object({ action: z.literal("clients"), q: query, offset }),
  z.object({ action: z.literal("historical_matches"), client: id, currency: z.enum(CURRENCIES),
    title: z.string().trim().min(2).max(160), event: z.iso.date().nullable(),exclude:id.optional() }),
  z.object({ action: z.literal("request"), requestId: id, combined: z.boolean() }),
  z.object({ action: z.literal("cancel_request"), requestId: id, combined: z.boolean() }),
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
    if(input.action==="reconciliation"){
      const {data,error}=await db.rpc("crisdal_finance_reconciliation_details",{p_actor:actor,p_voucher:input.voucher});
      return error?unavailable():data?reply(data):reply({error:"Comprobante no disponible."},404);
    }
    if(input.action==="purchase"){
      const {data,error}=await db.from("crisdal_finance_purchase_projection")
        .select("supplier_name,type,series,number,issued_on,tax_id,source_documented_minor,review_status,private_reference,shared_document_expense_id,possible_duplicate")
        .eq("expense_id",input.expense).maybeSingle();
      return error?unavailable():reply({document:data});
    }
    if (!auth.session.capabilities.includes("finance.write")) return reply({ error: "Permiso insuficiente." }, 403);
    if(input.action==="purchase_matches"){
      const {data,error}=await db.rpc("crisdal_finance_purchase_candidates",{p_actor:actor,p_expense:input.expense,
        p_tax:input.tax,p_type:input.type,p_series:input.series,p_number:input.number});
      return error||!Array.isArray(data)?unavailable():reply({matches:data});
    }
    if(input.action==="clients"){
      const {data,error}=await db.rpc("crisdal_finance_find_clients",{p_actor:actor,p_query:input.q,p_offset:input.offset});
      return error||!data?unavailable():reply(data);
    }
    if(input.action==="historical_matches"){
      const norm=(s:string)=>s.toLowerCase().trim().replace(/\s+/g," ");
      const checks=await Promise.all([
        db.rpc("crisdal_finance_find_accounts",{p_actor:actor,p_currency:input.currency,p_query:input.title.slice(0,100),p_account:null,p_client:input.client,p_project:null,p_offset:0}),
        input.event?db.rpc("crisdal_finance_find_accounts",{p_actor:actor,p_currency:input.currency,p_query:input.event,p_account:null,p_client:input.client,p_project:null,p_offset:0}):null,
      ]);
      if(checks.some(result=>result?.error))return unavailable();
      const possible=checks.some(result=>result?.data?.accounts?.some((account:{id:string;title:string;event_date:string|null})=>
        account.id!==input.exclude&&(norm(account.title)===norm(input.title)||(input.event&&account.event_date===input.event))));
      return reply({possible});
    }
    if (input.action === "cancel_request") {
      if(!await financeWritesEnabled())return reply({error:FINANCE_READ_ONLY_MESSAGE},423);
      const {data,error}=await db.rpc("crisdal_finance_cancel_request",{
        p_actor:actor,p_request:input.requestId,p_combined:input.combined,
        p_ip_hash:fingerprint(request.headers.get("x-real-ip")||"finance:unknown"),
      });
      if(error?.message==="FINANCE_FORBIDDEN")return reply({error:"Permiso insuficiente."},403);
      if(error?.message==="FINANCE_READ_ONLY")return reply({error:FINANCE_READ_ONLY_MESSAGE},423);
      return error||!data?unavailable():reply({state:data});
    }
    if (input.action === "request") {
      const requestId = input.requestId.toLowerCase();
      const derived = createHash("md5").update("crisdal:receipt+voucher:receipt:" + requestId).digest("hex");
      const compoundId = derived.replace(/^(........)(....)(....)(....)/, "$1-$2-$3-$4-");
      const { data, error } = await db.from("crisdal_finance_requests")
        .select("action,result_id").eq("actor_id", actor).eq("request_id", input.combined ? compoundId : requestId).maybeSingle();
      return error ? unavailable() : reply({recorded:Boolean(data?.result_id),
        state:data?.result_id?"recorded":data?.action==="cancelled"?"cancelled":"pending"});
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
