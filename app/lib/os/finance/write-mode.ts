import type { Capability } from "../capabilities";

/** Unset/empty/0/false/off are normal operation. Unknown values fail closed. */
export function financeReadOnly(value: string | undefined): boolean {
  return !["", "0", "false", "off"].includes((value ?? "").trim().toLowerCase());
}

/** Restrict the resolved session, never mutate role definitions or grant a capability. */
export function restrictFinanceCapabilities(
  capabilities: readonly Capability[], readOnly: boolean,
): readonly Capability[] {
  return readOnly ? capabilities.filter(capability => capability !== "finance.write") : capabilities;
}

export const FINANCE_READ_ONLY_MESSAGE =
  "Finanzas está temporalmente en modo solo lectura. Puedes consultar y exportar, pero no registrar ni modificar operaciones.";
