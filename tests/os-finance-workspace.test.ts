import assert from "node:assert/strict";
import test from "node:test";
import { importedMinor, parseSunatPdfText } from "../app/lib/os/finance/document-import";
import { financeContextHref, suggestedCollection, suggestedInstallments, type WorkspaceAccount } from "../app/lib/os/finance/workspace";

const PDF_SAMPLE = [
  "EMISOR SINTÉTICO DE PRUEBAS",
  "RUC: 10000000001",
  "BOLETA DE VENTA ELECTRÓNICA",
  "EB01-0009",
  "Fecha de emisión: 26/11/2025",
  "Cliente: RECEPTOR DE ENSAYO",
  "DNI: 00000001",
  "Moneda: SOLES",
  "Cantidad Unidad Descripción Valor Unitario Descuento Importe de Venta",
  "1.00 UNIDAD Cobertura audiovisual de prueba 500.00 0.00 500.00",
  "grabación y edición de una escena",
  "Op. Gravada: S/ 500.00",
  "Importe total: S/ 500.00",
  "Total: S/ 500.00",
  "IGV: S/ 0.00",
].join("\n");

test("PDF transcribes numbers, multiline concept and zero tax without duplicating a total", () => {
  const doc = parseSunatPdfText(PDF_SAMPLE);
  assert.equal(doc.number, "EB01-0009");
  assert.equal(doc.date, "2025-11-26");
  assert.equal(doc.amountMinor, 50000);
  assert.equal(doc.currency, "PEN");
  assert.equal(doc.issuerRuc, "10000000001");
  assert.equal(doc.documentNumber, "00000001");
  assert.equal(doc.igvMinor, 0);
  assert.equal(doc.taxBases.taxed, 50000);
  assert.equal(doc.items[0].quantity, 1);
  assert.equal(doc.items[0].description, "Cobertura audiovisual de prueba grabación y edición de una escena");
  assert.equal(parseSunatPdfText(PDF_SAMPLE.replace("\nIGV: S/ 0.00", "")).igvMinor, null);
  assert.equal(Object.hasOwn(doc, "paymentMethod"), false);
});

test("missing, conflicting and unsupported data fail closed or request review", () => {
  assert.throws(() => parseSunatPdfText(""), /texto legible/);
  assert.throws(() => parseSunatPdfText("FACTURA ELECTRÓNICA\nFA01-10"), /revisión contable/);
  const conflict = parseSunatPdfText(PDF_SAMPLE.replace("Total: S/ 500.00", "Total: S/ 501.00"));
  assert.equal(conflict.amountMinor, null);
  assert.match(conflict.warnings.join(" "), /varios valores/);
  const fractional = parseSunatPdfText(PDF_SAMPLE.replace("1.00 UNIDAD", "1.50 UNIDAD"));
  assert.equal(fractional.items.length, 0);
  assert.match(fractional.warnings.join(" "), /cantidades enteras/);
});

test("localized fiscal amounts use integer cents and validate grouping", () => {
  assert.equal(importedMinor("1.234,56"), 123456);
  assert.equal(importedMinor("1,234.56"), 123456);
  assert.equal(importedMinor("1 234,56"), 123456);
  assert.throws(() => importedMinor("12,34.56"));
  assert.throws(() => importedMinor("-50.00"));
});

test("advance and balance are exact, including an odd cent and partial payments", () => {
  assert.deepEqual(suggestedInstallments(49900).map(i => i.amountMinor), [24950, 24950]);
  assert.deepEqual(suggestedInstallments(101).map(i => i.amountMinor), [51, 50]);
  assert.deepEqual(suggestedInstallments(49900, 100).map(i => i.amountMinor), [49900]);
  assert(suggestedInstallments(49900).every(i => i.dueOn === null));
  const account = { total_minor: 49900, received_minor: 10000, refunded_minor: 0, pending_minor: 39900 } as WorkspaceAccount;
  assert.equal(suggestedCollection(account, "advance"), 14950);
  assert.equal(suggestedCollection(account, "balance"), 39900);
  assert.equal(suggestedCollection(account, "payment"), null);
  assert.equal(financeContextHref({project:"project-id"}, "gasto"), "/panel/finanzas?project=project-id&accion=gasto");
});
