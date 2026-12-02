import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import { formatMoney, type FinanceVoucher } from "./operations";

const WIDTH = 595;
const HEIGHT = 842;
const MARGIN = 44;
const gold = rgb(250 / 255, 183 / 255, 19 / 255);
const charcoal = rgb(0.1, 0.09, 0.08);
const warmWhite = rgb(0.99, 0.98, 0.95);
const muted = rgb(0.31, 0.29, 0.25);
const disclaimer = "Resumen comercial de CRISDAL · No sustituye el comprobante electrónico original emitido en SUNAT";

function wrap(text: string, font: PDFFont, size: number) {
  const maxWidth = WIDTH - MARGIN * 2;
  const lines: string[] = [];
  let line = "";
  for (const word of text.trim().split(/\s+/)) {
    const next = line ? line + " " + word : word;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) { line = next; continue; }
    if (line) lines.push(line);
    line = "";
    for (const letter of word) {
      if (font.widthOfTextAtSize(line + letter, size) > maxWidth) { lines.push(line); line = ""; }
      line += letter;
    }
  }
  return line ? [...lines, line] : lines;
}

export async function renderCommercialSummary(voucher: FinanceVoucher, symbol?: Uint8Array) {
  const pdf = await PDFDocument.create();
  pdf.setTitle("Resumen comercial CRISDAL");
  pdf.setLanguage("es-PE");
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = symbol ? await pdf.embedPng(symbol) : null;
  const money = (minor: number) => formatMoney(minor,voucher.currency).replace(/\u00a0/g," ");
  let y = 0;
  function addPage() {
    const next = pdf.addPage([WIDTH,HEIGHT]);
    next.drawRectangle({x:0,y:HEIGHT-121,width:WIDTH,height:121,color:charcoal});
    if (logo) next.drawImage(logo,{x:MARGIN,y:HEIGHT-82,width:44,height:41});
    next.drawText("CRISDAL AGENCY", {x:logo?MARGIN+56:MARGIN,y:HEIGHT-55,size:12,font:bold,color:gold});
    next.drawText("Resumen comercial", {x:logo?MARGIN+56:MARGIN,y:HEIGHT-82,size:23,font:bold,color:warmWhite});
    next.drawRectangle({x:MARGIN,y:75,width:WIDTH-MARGIN*2,height:1,color:gold});
    wrap(disclaimer,font,11).forEach((line,i) => next.drawText(line,{x:MARGIN,y:57-i*14,size:11,font,color:charcoal}));
    y = HEIGHT-158;
    return next;
  }
  let page = addPage();
  function field(label: string, value: string) {
    const lines = wrap(value,font,12);
    if (y < 105 + 16 * Math.min(3, lines.length)) page = addPage();
    page.drawText(label,{x:MARGIN,y,size:10,font:bold,color:muted});
    y -= 18;
    for (const line of lines) {
      if (y < 104) page = addPage();
      page.drawText(line,{x:MARGIN,y,size:12,font,color:charcoal});
      y -= 16;
    }
    y -= 14;
  }
  field("BOLETA REGISTRADA", voucher.series + "-" + voucher.number + " · Emitida " + voucher.issued_on);
  field("EMISOR", "RUC " + voucher.issuer_ruc);
  field("RECEPTOR", [voucher.customer, [voucher.document_type,voucher.document_number].filter(Boolean).join(" ")].filter(Boolean).join(" · ") || "Sin datos consignados");
  field("SERVICIO", voucher.description);
  field("TOTAL REGISTRADO", money(voucher.total_minor) + " (" + voucher.currency + ")");
  if (voucher.igv_minor !== null) field("IGV CONSIGNADO", money(voucher.igv_minor));
  if (voucher.discount_minor != null) field("DESCUENTO CONSIGNADO", money(voucher.discount_minor));
  for (const item of voucher.items ?? []) {
    field("DETALLE TRANSCRITO", item.quantity + " × " + item.description + " · Unitario " + money(item.unitMinor) + " · Importe " + money(item.lineMinor));
  }
  return pdf.save();
}
