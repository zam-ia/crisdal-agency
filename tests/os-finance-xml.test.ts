import test from "node:test";
import assert from "node:assert/strict";
import { parseSunatXml } from "../app/lib/os/finance/xml-import";
import { renderCommercialSummary } from "../app/lib/os/finance/commercial-summary";
import { PDFDocument } from "pdf-lib";
import type { FinanceVoucher } from "../app/lib/os/finance/operations";

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
 xmlns:b="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
 xmlns:a="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">
  <b:ID>EB01-0009</b:ID><b:IssueDate>2025-11-26</b:IssueDate><b:InvoiceTypeCode>03</b:InvoiceTypeCode>
  <b:DocumentCurrencyCode>PEN</b:DocumentCurrencyCode>
  <a:AccountingSupplierParty><a:Party><a:PartyIdentification><b:ID schemeID="6">10000000001</b:ID></a:PartyIdentification></a:Party></a:AccountingSupplierParty>
  <a:AccountingCustomerParty><a:Party>
   <a:PartyIdentification><b:ID schemeID="1">00000001</b:ID></a:PartyIdentification>
   <a:PartyLegalEntity><b:RegistrationName>Receptor sintético</b:RegistrationName></a:PartyLegalEntity>
  </a:Party></a:AccountingCustomerParty>
  <a:TaxTotal><a:TaxSubtotal>
    <b:TaxableAmount currencyID="PEN">500.00</b:TaxableAmount><b:TaxAmount currencyID="PEN">0.00</b:TaxAmount>
    <a:TaxCategory><a:TaxScheme><b:ID>1000</b:ID></a:TaxScheme></a:TaxCategory>
  </a:TaxSubtotal></a:TaxTotal>
  <a:LegalMonetaryTotal><b:PayableAmount currencyID="PEN">500.00</b:PayableAmount></a:LegalMonetaryTotal>
  <a:InvoiceLine><b:InvoicedQuantity>1.00</b:InvoicedQuantity><b:LineExtensionAmount currencyID="PEN">500.00</b:LineExtensionAmount>
    <a:Item><b:Description>Servicio audiovisual sintético</b:Description></a:Item>
    <a:Price><b:PriceAmount currencyID="PEN">500.0000</b:PriceAmount></a:Price>
  </a:InvoiceLine>
</Invoice>`;

test("namespace-aware UBL import preserves zero and reads a canonical boleta with literal cents", () => {
  const result = parseSunatXml(xml);
  assert.equal(result.source, "xml");
  assert.equal(result.number, "EB01-0009");
  assert.equal(result.documentNumber, "00000001");
  assert.equal(result.amountMinor, 50000);
  assert.equal(result.igvMinor, 0);
  assert.equal(result.discountMinor, null);
  assert.equal(result.taxBases.taxed, 50000);
  assert.equal(result.items[0].quantity, 1);
  const noTax = parseSunatXml(xml.replace(/<a:TaxTotal>[\s\S]*?<\/a:TaxTotal>/, ""));
  assert.equal(noTax.igvMinor, null);
  assert.equal(parseSunatXml(xml.replace("1.00","1.50")).items.length,0);
});

test("rejects DTD, oversized files, excess depth, ambiguity, incorrect types and mixed currencies", () => {
  assert.throws(() => parseSunatXml(xml.replace("<Invoice ","<!DOCTYPE Invoice SYSTEM 'urn:qa:external'><Invoice ")), /DTD/);
  assert.throws(() => parseSunatXml(xml.replace("<Invoice ","<!DOCTYPE Invoice [<!ENTITY x 'AAAA'>]><Invoice ")), /DTD/);
  assert.throws(() => parseSunatXml(" ".repeat(4 * 1024 * 1024 + 1)), /4 MB/);
  assert.throws(() => parseSunatXml(xml.replace("</Invoice>", "<b:Note>".repeat(25) + "</b:Note>".repeat(25) + "</Invoice>")), /límites/);
  assert.throws(() => parseSunatXml(xml.replace(">03<",">01<")), /tipo 03/);
  assert.throws(() => parseSunatXml(xml.replace("Invoice-2\"", "Unknown-2\"")), /tipo 03/);
  assert.throws(() => parseSunatXml(xml.replace("schemeID=\"6\"","schemeID=\"1\"")), /emisor/);
  assert.throws(() => parseSunatXml(xml.replace('PayableAmount currencyID="PEN"', 'PayableAmount currencyID="USD"')), /Moneda inconsistente/);
  assert.throws(() => parseSunatXml(xml.replace("<b:ID>EB01", "<b:ID>EB01-8</b:ID><b:ID>EB01")), /duplicados/);
});

test("private commercial summary accepts Spanish accents, long labels and multipage detail", async () => {
  const doc=await renderCommercialSummary({
    series:"EB01",number:"9",issued_on:"2025-11-26",issuer_ruc:"10000000001",currency:"USD",
    document_type:"DNI",document_number:"00000001",customer:"Compañía sintética",description:"Servicio audiovisual de verificación",
    total_minor:50000,igv_minor:0,discount_minor:null,
    items:Array.from({length:20},()=>({ quantity:1, description:"Cobertura fotográfica y transmisión".repeat(6),unitMinor:2500,lineMinor:2500 })),
  } as FinanceVoucher);
  assert.equal(Buffer.from(doc.subarray(0,5)).toString(),"%PDF-");
  const opened=await PDFDocument.load(doc);
  assert.ok(opened.getPageCount()>1);
  assert.equal(opened.getTitle(),"Resumen comercial CRISDAL");
});
