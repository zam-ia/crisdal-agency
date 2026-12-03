export const EXPENSE_CATEGORIES = {
  mobility: "Movilidad", meals: "Alimentación", crew: "Personal externo",
  editing: "Edición", equipment: "Equipos", rental: "Alquiler", software: "Software",
  advertising: "Publicidad propia", services: "Servicios", fees: "Comisiones",
  maintenance: "Mantenimiento", other: "Otros",
} as const;

export type ExpenseCategory = keyof typeof EXPENSE_CATEGORIES;

export const expenseOptions: Record<"direct" | "fixed" | "other", ExpenseCategory[]> = {
  direct: ["mobility","meals","crew","editing","equipment","rental","other"],
  fixed: ["software","services","rental","maintenance","other"],
  other: ["advertising","fees","services","other"],
};

export function isExpenseCategory(value: string): value is ExpenseCategory {
  return Object.hasOwn(EXPENSE_CATEGORIES,value);
}
