import { limaDate, parseMoney, parseVoucherNumber, type VoucherItem } from "./operations";

export type ImportedVoucher = {
  source: "pdf" | "xml";
  number: string | null;
  date: string | null;
  currency: "PEN" | "USD" | null;
  issuerRuc: string | null;
  customer: string | null;
  documentType: "DNI" | "RUC" | null;
  documentNumber: string | null;
  amountMinor: number | null;
  igvMinor: number | null;
  discountMinor: number | null;
  description: string | null;
  items: VoucherItem[];
  taxBases: { taxed: number | null; exempt: number | null; unaffected: number | null };
  warnings: string[];
};

const normalized = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const amountText = "[\\d][\\d.,\\u00a0 ]*";
const itemHeading = /cantidad.*(?:descripcion|detalle).*valor unitario/;
const detailEnd = /^(?:importe total|total(?: a pagar| de venta| descuentos?)?|sub\s*total(?: ventas?)?|op(?:eracion(?:es)?)?\.?\s*(?:gravadas?|exoneradas?|inafectas?|gratuitas?)|anticipos?|descuentos?|igv|isc|icbper|otros\s+(?:cargos|tributos|descuentos)|redondeo|monto de redondeo|son|observaciones?|forma de pago|esta es una representacion)(?:\s*:|\s+(?:s\/|us\$|pen|usd|\d)|\s*$)/i;

export function pdfTextRows(parts:readonly {x:number;y:number;value:string}[]) {
  const sorted = parts.filter(part=>part.value.trim()&&Number.isFinite(part.x)&&Number.isFinite(part.y))
    .toSorted((a,b)=>b.y-a.y||a.x-b.x);
  const rows:{y:number; parts:typeof sorted}[] = [];
  for (const part of sorted) {
    const previous = rows.at(-1);
    if (previous && Math.abs(previous.y-part.y)<2) previous.parts.push(part);
    else rows.push({y:part.y,parts:[part]});
  }
  return rows.map(row=>row.parts.sort((a,b)=>a.x-b.x).map(part=>part.value).join(" "));
}

export function importedMinor(value: string) {
  let numeric = value.trim();
  if (!/^\d[\d., \u00a0]*$/.test(numeric)) throw new Error("Importe del documento no reconocido.");
  if (/[ \u00a0]/.test(numeric)) {
    if (!/^\d{1,3}(?:[ \u00a0]\d{3})+(?:[.,]\d{1,2})?$/.test(numeric)) throw new Error("Separador de miles inválido.");
    numeric = numeric.replace(/[ \u00a0]/g, "");
  }
  const separators = numeric.match(/[.,]/g) ?? [];
  if (separators.length) {
    const last = Math.max(numeric.lastIndexOf("."), numeric.lastIndexOf(","));
    const fractional = numeric.slice(last + 1);
    if (fractional.length === 1 || fractional.length === 2) {
      const whole = numeric.slice(0, last);
      const group = numeric[last] === "." ? "," : "\\.";
      if (!/^\d+$/.test(whole) && !new RegExp("^\\d{1,3}(?:" + group + "\\d{3})+$").test(whole)) throw new Error("Importe ambiguo.");
      numeric = whole.replace(/[.,]/g, "") + "." + fractional;
    } else {
      if (!/^\d{1,3}([.,])\d{3}(?:\1\d{3})*$/.test(numeric)) throw new Error("Importe ambiguo.");
      numeric = numeric.replace(/[.,]/g, "");
    }
  }
  return parseMoney(numeric);
}

export function issuedDate(value: string) {
  const localized = /^(\d{2})[/.-](\d{2})[/.-](\d{4})$/.exec(value);
  const day = localized ? [localized[3], localized[2], localized[1]].join("-") : value;
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(day)) return null;
  const parsed = new Date(day + "T00:00:00Z");
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === day && day <= limaDate() ? day : null;
}

export function fiscalCurrency(value: string) {
  const currency = normalized(value).trim();
  return /^(pen|sol(?:es)?|nuevo(?:s)? sol(?:es)?|s\/\.?)$/.test(currency) ? "PEN"
    : /^(usd|dolar(?:es)?(?: americanos?)?|us\$)$/.test(currency) ? "USD" : null;
}

function moneyAt(lines: string[], label: string, warnings: string[], name: string) {
  const hits = lines.flatMap((line) => {
    const found = new RegExp("^" + label + "\\s*:?\\s*(?:S/\\.?|US\\$|PEN|USD)?\\s*(" + amountText + ")\\s*$", "i").exec(line);
    if (!found) return [];
    try { return [importedMinor(found[1])]; }
    catch { warnings.push("Importe ilegible en " + name + "."); return []; }
  });
  const values = [...new Set(hits)];
  if (values.length > 1) warnings.push("Hay varios valores distintos para " + name + ".");
  return values.length === 1 ? values[0] : null;
}

function readItems(lines: string[], warnings: string[]): VoucherItem[] {
  const start = lines.findIndex((line,i) => /^cantidad\b/.test(normalized(line))
    && itemHeading.test(normalized(lines.slice(i,i+3).join(" "))));
  if (start < 0) return [];
  const rows: VoucherItem[] = [];
  for (const line of lines.slice(start + 1)) {
    if (detailEnd.test(normalized(line))) break;
    const match = /^([0-9]+(?:[.,][0-9]+)?)\s+(?:UNIDAD(?:ES)?|UND|NIU|ZZ|SERVICIO)\s+(.+?)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)$/i.exec(line);
    if (match) {
      const exact = /^(?:[1-9]\d{0,4})(?:[.,]0+)?$/.test(match[1]);
      if (!exact || Number(match[1].split(/[.,]/)[0]) > 10000) {
        warnings.push("La cantidad de una línea requiere revisión. El detalle admite cantidades enteras.");
        return [];
      }
      try {
        rows.push({ quantity: Number(match[1].split(/[.,]/)[0]), description: match[2], unitMinor: importedMinor(match[3]), lineMinor: importedMinor(match[5]) });
      } catch { warnings.push("Revisa los valores del detalle de servicios."); return []; }
    } else if (rows.length && /^[\p{L}]/u.test(line)) {
      rows[rows.length - 1].description += " " + line;
    }
  }
  if (rows.length > 20 || rows.some(row => row.description.length > 240)) {
    warnings.push("El detalle supera el límite del registro. Consulta el original.");
    return [];
  }
  return rows;
}

export function parseSunatPdfText(text: string): ImportedVoucher {
  const lines = text.split(/\r?\n/).map(line => line.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (!lines.length) throw new Error("El PDF no contiene texto legible. Usa el registro manual.");
  const canonical = lines.map(normalized);
  if (canonical.some(line => /^(?:factura elect|nota de (?:credito|debito))/.test(line))) {
    throw new Error("El documento requiere revisión contable. Este registro admite boletas.");
  }
  if (!canonical.some(line => /\bboleta de venta\b/.test(line))) {
    throw new Error("No se pudo identificar una boleta de venta. Revisa el original o usa el registro manual.");
  }
  const warnings: string[] = [];
  const fiscalNumber = [...new Set((text.match(/\b[A-Z][A-Z0-9]{3}\s*-\s*\d{1,8}\b/gi) ?? [])
    .map(n => parseVoucherNumber(n)).filter(n => n && /^[BE]/.test(n.series)).map(n => n!.series + "-" + n!.number))];
  const buyerLabel = /^(?:senor(?:\s*\(es\)|es)?|cliente|adquirente|receptor|razon social)\s*:/i;
  const buyerLine = canonical.findIndex(line => buyerLabel.test(line));
  const header = canonical.join("\n");
  const date = issuedDate(header.match(/\bfecha de emision\s*:\s*(\d{2}[/.-]\d{2}[/.-]\d{4}|\d{4}-\d{2}-\d{2})\b/)?.[1] ?? "");
  const issuerRuc = lines.slice(0, buyerLine >= 0 ? buyerLine : Math.min(8, lines.length))
    .find(line => /\bRUC\s*[:.]?\s*\d{11}\b/i.test(line))?.match(/\bRUC\s*[:.]?\s*(\d{11})\b/i)?.[1] ?? null;
  const documentLines = buyerLine >= 0 ? lines.slice(buyerLine, buyerLine + 5) : lines.filter(line => /\bDNI\b/i.test(line));
  const document = documentLines.map(line => /(?:^|\s)(DNI|RUC)\s*[:.]?\s*(\d{8}|\d{11})(?!\d)/i.exec(line)).find(Boolean);
  const docType = document?.[1].toUpperCase() === "DNI" ? "DNI" : "RUC";
  const docNumber = document?.[2]?.length === (docType === "DNI" ? 8 : 11) ? document[2] : null;
  const customer = buyerLine >= 0 ? lines[buyerLine].split(/:(.*)/s)[1]?.split(/\s+(?:DNI|RUC)\s*:/i)[0]?.trim() || null : null;
  const currency = fiscalCurrency(header.match(/\b(?:tipo de )?moneda\s*:\s*(nuevos? soles?|soles?|dolares? americanos?|dolares?|pen|usd|s\/\.?|us\$)(?=\s|$)/)?.[1] ?? "");
  const amountMinor = moneyAt(canonical, "(?:importe total|total(?: a pagar| de venta)?)", warnings, "total");
  const igvMinor = moneyAt(canonical, "igv", warnings, "IGV");
  const discountMinor = moneyAt(canonical, "(?:total descuentos?|descuentos?)", warnings, "descuento");
  const items = readItems(lines, warnings);
  const number = fiscalNumber.length === 1 ? fiscalNumber[0] : null;
  if (!number || !date || !currency || !issuerRuc || !amountMinor) warnings.push("Faltan datos esenciales por revisar.");
  return {
    source: "pdf", number, date, currency, issuerRuc, customer,
    documentType: docNumber ? docType : null, documentNumber: docNumber, amountMinor, igvMinor, discountMinor,
    description: items.length === 1 ? items[0].description : null, items,
    taxBases: {
      taxed: moneyAt(canonical, "(?:op\\.?|operacion(?:es)?) gravada[s]?", warnings, "operaciones gravadas"),
      exempt: moneyAt(canonical, "(?:op\\.?|operacion(?:es)?) exonerada[s]?", warnings, "operaciones exoneradas"),
      unaffected: moneyAt(canonical, "(?:op\\.?|operacion(?:es)?) inafecta[s]?", warnings, "operaciones inafectas"),
    },
    warnings,
  };
}
