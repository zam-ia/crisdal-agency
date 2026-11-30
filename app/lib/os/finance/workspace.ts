import { z } from "zod";
import { FINANCE_LIMIT, type FinanceAccount, type FinanceMovement } from "./operations";

export const DOCUMENT_PREFERENCES = ["unspecified", "requested", "not_requested"] as const;
export const DOCUMENT_LABELS = {
  no_movement: "Sin cobros registrados",
  pending_review: "Comprobante pendiente de revisar",
  partially_linked: "Documentación parcial",
  registered: "Comprobantes vinculados",
  needs_review: "Requiere revisión documental",
} as const;

export const installmentSchema = z.object({
  label: z.string().trim().min(1).max(60),
  amountMinor: z.number().int().min(1).max(FINANCE_LIMIT),
  dueOn: z.iso.date().nullable(),
});
export type Installment = z.infer<typeof installmentSchema>;
export type WorkspaceAccount = FinanceAccount & {
  document_status?: keyof typeof DOCUMENT_LABELS;
  document_preference?: (typeof DOCUMENT_PREFERENCES)[number];
  installments?: Installment[];
};
export type AccountResults = { accounts: WorkspaceAccount[]; total: number };
export type ReceiptResults = { receipts: FinanceMovement[]; total: number };
export type CollectionAction = "advance" | "payment" | "balance";

export function suggestedInstallments(totalMinor: number, percent = 50): Installment[] {
  if (!Number.isSafeInteger(totalMinor) || totalMinor <= 0 || totalMinor > FINANCE_LIMIT
    || !Number.isInteger(percent) || percent < 1 || percent > 100) throw new Error("Revisa el contrato y el porcentaje.");
  const advance = Number((BigInt(totalMinor) * BigInt(percent) + 50n) / 100n);
  if (advance === totalMinor || advance === 0) return [{ label: "Pago total", amountMinor: totalMinor, dueOn: null }];
  return [
    { label: "Adelanto", amountMinor: advance, dueOn: null },
    { label: "Saldo al finalizar", amountMinor: totalMinor - advance, dueOn: null },
  ];
}

export function suggestedCollection(account: WorkspaceAccount, action: CollectionAction) {
  const paid = Math.max(0, account.received_minor - account.refunded_minor);
  if (action === "balance") return Math.max(0, account.pending_minor);
  if (action === "payment") return null;
  const first = (account.installments?.length ? account.installments : suggestedInstallments(account.total_minor))[0];
  const remainder = Math.max(0, Math.min(account.pending_minor, first.amountMinor - paid));
  return remainder || null;
}

export function receiptBalance(account: FinanceAccount, paidMinor: number) {
  return account.pending_minor - paidMinor;
}

export type FinanceContext = { client?: string; project?: string; account?: string };

export function financeContextHref(context: FinanceContext, action?: "cobro" | "gasto" | "boleta") {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(context)) if (value) params.set(key, value);
  if (action) params.set("accion", action);
  return "/panel/finanzas?" + params.toString();
}
