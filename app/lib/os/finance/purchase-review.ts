/** Internal review completeness, not tax validation or deductibility. */
export type PurchaseReviewInput = {
  documentType: string; reviewStatus: string;
  supplier: string | null; series: string | null; number: string | null;
  date: string | null; taxId: string | null; amountMinor: number | null;
};

const formalTypes = ["invoice", "receipt", "honorarium"];
export function purchaseReviewIssue(input: PurchaseReviewInput): string | null {
  if (input.reviewStatus !== "reviewed") return null;
  if (input.documentType === "pending") return "Elige el tipo de comprobante antes de marcarlo como revisado.";
  if (!input.supplier?.trim() || !input.date || input.amountMinor === null)
    return "Para marcarlo como revisado, completa proveedor, fecha de emisión e importe documentado.";
  if (formalTypes.includes(input.documentType) &&
      (!/^\d{11}$/.test(input.taxId?.trim() ?? "") || !input.series?.trim() || !input.number?.trim()))
    return "Completa el RUC del emisor, la serie y el número. Si no aparecen en el original, deja el documento por revisar.";
  return null;
}

/** Return null for incomplete identities; never infer an identity from dates or amounts. */
export function purchaseIdentity(input: Pick<PurchaseReviewInput,"documentType"|"taxId"|"series"|"number">): string | null {
  const taxId = input.taxId?.trim() ?? "";
  const series = input.series?.trim().toUpperCase() ?? "";
  const number = input.number?.trim().toUpperCase() ?? "";
  if (!formalTypes.includes(input.documentType) || !/^\d{11}$/.test(taxId) || !series || !number) return null;
  const normalizedNumber = /^\d+$/.test(number) ? number.replace(/^0+(?=\d)/,"") : number;
  return JSON.stringify([taxId,input.documentType,series,normalizedNumber]);
}
