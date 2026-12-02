import { SaxesParser, type SaxesTagNS } from "saxes";
import { fiscalCurrency, importedMinor, issuedDate, type ImportedVoucher } from "./document-import";
import { parseVoucherNumber, type VoucherItem } from "./operations";

const UBL = "urn:oasis:names:specification:ubl:schema:xsd:";
const INVOICE = UBL + "Invoice-2";
const CBC = UBL + "CommonBasicComponents-2";
const CAC = UBL + "CommonAggregateComponents-2";
const MAX_BYTES = 4 * 1024 * 1024;

type Element = { tag: SaxesTagNS; children: Element[]; text: string };
const parts = (parent: Element | undefined, uri: string, name: string) =>
  parent?.children.filter(child => child.tag.uri === uri && child.tag.local === name) ?? [];
function one(parent: Element | undefined, uri: string, name: string) {
  const nodes = parts(parent, uri, name);
  if (nodes.length > 1) throw new Error("El XML contiene campos fiscales duplicados. Revisa el original.");
  return nodes[0];
}
const content = (node?: Element) => node?.text.trim() || null;
const value = (node: Element | undefined, name: string) => content(one(node, CBC, name));

function parseTree(xml: string) {
  if (!xml || new TextEncoder().encode(xml).byteLength > MAX_BYTES) throw new Error("Selecciona un XML de hasta 4 MB.");
  const parser = new SaxesParser({ xmlns: true });
  const stack: Element[] = [];
  let root: Element | undefined;
  let count = 0;
  parser.on("doctype", () => { throw new Error("El XML contiene una declaración DTD y se rechazó."); });
  parser.on("error", () => { throw new Error("El documento XML no es válido."); });
  parser.on("opentag", tag => {
    if (++count > 5000 || stack.length >= 24 || Object.keys(tag.attributes).length > 30) {
      throw new Error("El XML supera los límites de lectura.");
    }
    const node = { tag, children: [], text: "" };
    const parent = stack.at(-1);
    if (parent) parent.children.push(node); else root = node;
    stack.push(node);
  });
  function text(part: string) {
    const node = stack.at(-1);
    if (node) {
      if (node.text.length + part.length > 12000) throw new Error("El XML supera los límites de lectura.");
      node.text += part;
    }
  }
  parser.on("text", text);
  parser.on("cdata", text);
  parser.on("closetag", () => { stack.pop(); });
  parser.write(xml).close();
  return root;
}

function currencyAttribute(node: Element) {
  return node.tag.attributes.currencyID?.value;
}

function monetary(node: Element | undefined, currency: "PEN" | "USD", name: string) {
  if (!node) return null;
  if (currencyAttribute(node) !== currency) throw new Error("Moneda inconsistente en " + name + ".");
  const raw = content(node) ?? "";
  if (!/^\d{1,13}(?:\.\d{1,2}0*)?$/.test(raw)) throw new Error("Importe inválido en " + name + ".");
  const [whole, decimal] = raw.split(".");
  return importedMinor(decimal ? whole + "." + decimal.slice(0,2) : whole);
}

function party(parent: Element, name: string) {
  const info = one(one(parent, CAC, name), CAC, "Party");
  const identifiers = parts(info, CAC, "PartyIdentification").map(item => one(item, CBC, "ID")).filter(Boolean);
  const tax = one(info, CAC, "PartyTaxScheme");
  const companyId = one(tax, CBC, "CompanyID");
  const unique = [...new Set([...identifiers, companyId].map(content).filter(Boolean))];
  if (unique.length > 1) throw new Error("El XML contiene identificadores contradictorios en una parte.");
  const customer = value(one(info, CAC, "PartyLegalEntity"), "RegistrationName") ?? value(tax, "RegistrationName");
  const document = unique[0] ?? null;
  const identity = identifiers[0] ?? companyId;
  const scheme = identity?.tag.attributes.schemeID?.value;
  const docType = document && scheme === "6" && /^\d{11}$/.test(document) ? "RUC"
    : document && scheme === "1" && /^\d{8}$/.test(document) ? "DNI" : null;
  return { customer, document, docType } as const;
}

export function parseSunatXml(xml: string): ImportedVoucher {
  const root = parseTree(xml);
  if (root?.tag.uri !== INVOICE || root.tag.local !== "Invoice" || value(root, "InvoiceTypeCode") !== "03") {
    throw new Error("El XML debe corresponder a una boleta UBL de tipo 03.");
  }
  const number = value(root, "ID");
  const identifier = number && parseVoucherNumber(number);
  const date = issuedDate(value(root, "IssueDate") ?? "");
  const currency = fiscalCurrency(value(root, "DocumentCurrencyCode") ?? "");
  const supplier = party(root, "AccountingSupplierParty");
  const recipient = party(root, "AccountingCustomerParty");
  if (!number || !identifier || !/^[BE]/.test(identifier.series) || !date || !currency || supplier.docType !== "RUC" || !supplier.document) {
    throw new Error("Revisa serie, fecha, moneda y RUC del emisor en el XML original.");
  }
  const totals = one(root, CAC, "LegalMonetaryTotal");
  const amountMinor = monetary(one(totals, CBC, "PayableAmount"), currency, "el total");
  if (!amountMinor) throw new Error("No se identificó un total válido en el XML.");
  const discountMinor = monetary(one(totals, CBC, "AllowanceTotalAmount"), currency, "el descuento");
  let igvMinor: number | null = null;
  const taxBases: ImportedVoucher["taxBases"] = { taxed: null, exempt: null, unaffected: null };
  for (const total of parts(root, CAC, "TaxTotal")) {
    for (const subtotal of parts(total, CAC, "TaxSubtotal")) {
      const scheme = value(one(one(subtotal,CAC,"TaxCategory"),CAC,"TaxScheme"),"ID");
      if (scheme === "1000") {
        const amount = monetary(one(subtotal,CBC,"TaxAmount"),currency,"el IGV");
        if (amount !== null) igvMinor = (igvMinor ?? 0) + amount;
      }
      const type = scheme === "1000" ? "taxed" : scheme === "9997" ? "exempt" : scheme === "9998" ? "unaffected" : null;
      if (type) {
        const base = monetary(one(subtotal,CBC,"TaxableAmount"),currency,"la base tributaria");
        if (base !== null) taxBases[type] = (taxBases[type] ?? 0) + base;
      }
    }
  }
  const warnings: string[] = [];
  const lines = parts(root, CAC, "InvoiceLine");
  const items: VoucherItem[] = [];
  const concepts: string[] = [];
  if (lines.length > 20) warnings.push("El detalle supera el límite del registro. Consulta el original.");
  for (const line of lines.slice(0,20)) {
    const description = parts(one(line, CAC, "Item"), CBC, "Description").map(content).filter(Boolean).join(" ");
    if (description) concepts.push(description);
    const quantity = value(line, "InvoicedQuantity") ?? "";
    const unitMinor = monetary(one(one(line,CAC,"Price"),CBC,"PriceAmount"),currency,"el precio unitario");
    const lineMinor = monetary(one(line,CBC,"LineExtensionAmount"),currency,"el importe de línea");
    if (!/^[1-9]\d{0,4}(?:\.0+)?$/.test(quantity) || Number(quantity)>10000 || unitMinor===null || lineMinor===null || !description || description.length>240) continue;
    items.push({quantity:Number(quantity),description,unitMinor,lineMinor});
  }
  if (items.length !== lines.length) warnings.push("Parte del detalle requiere revisión. Contrasta cantidades y conceptos con el original.");
  if (recipient.document && !recipient.docType) warnings.push("El tipo de identificación del receptor requiere revisión.");
  return { source:"xml",number:identifier.series+"-"+identifier.number,date,currency,issuerRuc:supplier.document,
    customer:recipient.customer,documentType:recipient.docType,documentNumber:recipient.docType ? recipient.document : null,
    amountMinor,igvMinor,discountMinor,description:concepts.length===1&&concepts[0].length<=240?concepts[0]:null,
    items:items.length===lines.length?items:[],taxBases,warnings };
}

export async function readSunatXml(file: File) {
  if (!["","text/xml","application/xml"].includes(file.type) || !file.size || file.size>MAX_BYTES) {
    throw new Error("Selecciona un XML de hasta 4 MB.");
  }
  const text = new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
  if (!text.trimStart().startsWith("<")) throw new Error("El archivo no tiene contenido XML válido.");
  return parseSunatXml(text);
}
