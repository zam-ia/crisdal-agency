import { z } from "zod";
import { authorizePanelApi } from "../../../../lib/commercial/api-auth";
import { getSupabaseAdmin } from "../../../../lib/supabase-admin";
import { readBoundedJson } from "../../../../lib/os/bounded-json";
import { expenseOptions, isExpenseCategory } from "../../../../lib/os/finance/expense-categories";
import { CURRENCIES, FINANCE_LIMIT, PAYMENT_METHODS, limaDate } from "../../../../lib/os/finance/operations";
import { financeWritesEnabled, FINANCE_READ_ONLY_MESSAGE } from "../../../../lib/os/finance/runtime";
import { fingerprint } from "../../../../lib/os/security";

export const runtime = "nodejs";
const key = { requestId: z.uuid() };
const schema = z.discriminatedUnion("action", [
  z.object({ ...key, action: z.enum(["status", "close"]) }),
  z.object({ ...key, action: z.literal("record"), amountMinor: z.number().int().positive().max(FINANCE_LIMIT),
    currency: z.enum(CURRENCIES), date: z.iso.date(), method: z.enum(PAYMENT_METHODS), expenseClass: z.enum(["fixed", "other"]),
    expenseCategory: z.string().refine(isExpenseCategory), description: z.string().trim().min(1).max(240),
    reference: z.string().trim().max(160),
  }),
]);
const reply = (payload: unknown, status = 200) => Response.json(payload, { status, headers: { "Cache-Control": "no-store" } });
export async function POST(request: Request) {
  const authorization = await authorizePanelApi(request, "finance.expense.record", true);
  if ("response" in authorization) return authorization.response;
  const parsed = schema.safeParse(await readBoundedJson(request, 5500).catch(() => null));
  if (!parsed.success) return reply({ error: "Revisa el gasto y sus datos." }, 422);
  const input = parsed.data;
  const actor = authorization.session.userId;
  const db = getSupabaseAdmin();
  try {
    if (input.action === "status") {
      const { data, error } = await db.from("crisdal_finance_requests").select("action,result_id")
        .eq("actor_id", actor).eq("request_id", input.requestId).in("action", ["movement", "cancelled"]).maybeSingle();
      if (error) throw error;
      return reply({ state: data?.result_id ? "recorded" : data?.action === "cancelled" ? "cancelled" : "pending" });
    }
    if (!await financeWritesEnabled()) return reply({ error: FINANCE_READ_ONLY_MESSAGE }, 423);
    const auth = { p_actor: actor, p_request: input.requestId, p_ip_hash: fingerprint(request.headers.get("x-real-ip") || "finance:expense-only") };
    if (input.action === "close") {
      const { data, error } = await db.rpc("crisdal_finance_cancel_request", { ...auth, p_combined: false });
      if (error) throw error;
      return reply({ state: data });
    }
    if (!("expenseClass" in input) || !expenseOptions[input.expenseClass].includes(input.expenseCategory) || input.date > limaDate()) {
      return reply({ error: "Revisa la fecha, la categoría y el destino del gasto." }, 422);
    }
    const { action, requestId, ...fields } = input;
    void action; void requestId;
    const { data, error } = await db.rpc("crisdal_finance_write_expense", { ...auth,
      p_payload: { ...fields, kind: "expense", accountId: null, reference: fields.reference || null },
    });
    if (error?.message === "FINANCE_READ_ONLY") return reply({ error: FINANCE_READ_ONLY_MESSAGE }, 423);
    if (error?.message === "FINANCE_FORBIDDEN") return reply({ error: "Permiso insuficiente." }, 403);
    if (error || !data) throw error ?? new Error("No confirmation");
    return reply({ state: "recorded" });
  } catch { return reply({ error: "No se confirmó la operación. Verifica el guardado antes de reintentar." }, 503); }
}
