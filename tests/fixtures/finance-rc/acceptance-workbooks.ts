import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import { monthlyWorkbook, type MonthlyBook } from "../../../app/lib/os/finance/monthly-workbook";
import { monthlyPurchases } from "../../../app/lib/os/finance/monthly-export";
import { limaDate, normalizeVoucher, parseVoucherNumber } from "../../../app/lib/os/finance/operations";
import { parseSunatXml } from "../../../app/lib/os/finance/xml-import";

const actor = "00a00000-0000-4000-8000-000000000001";
const auth = "00a00000-0000-4000-8000-000000000002";
const month = process.env.FINANCE_FIXTURE_MONTH || limaDate().slice(0, 7);
const output = process.env.FINANCE_CAPTURE_DIR || path.join(tmpdir(), "crisdal-consolidation-workbooks");
const hash = "c".repeat(64);
const literal = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const json = (value: unknown) => literal(JSON.stringify(value)) + "::jsonb";

function sql(input: string) {
  const response = spawnSync(process.env.FINANCE_PSQL || "psql", [
    "-X", "-Atq", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-p", "55482", "-U", "postgres",
    "-d", "crisdal_finance_rc_accounting",
  ], { input, encoding: "utf8", windowsHide: true });
  assert.equal(response.status, 0, response.stderr || String(response.error));
  return response.stdout.trim();
}

async function main() {
  assert.match(month, /^\d{4}-(0[1-9]|1[0-2])$/);
  const issueDate = month + "-01";
  const paymentDate = month + "-02";
  const source = parseSunatXml(readFileSync(path.join(import.meta.dirname, "boleta-ensayo.xml"), "utf8")
    .replace("<cbc:IssueDate>2025-04-12</cbc:IssueDate>", `<cbc:IssueDate>${issueDate}</cbc:IssueDate>`));
  assert.equal(source.number, "EB01-0021");
  assert.equal(source.igvMinor, null);
  const sourceId = parseVoucherNumber(source.number)!;
  const normalized = normalizeVoucher(sourceId.series, sourceId.number);
  assert.equal(normalized.number, "21");

  const seed = `insert into auth.users(id) values('${auth}') on conflict do nothing;
    insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code)
      values('${actor}','${auth}','contabilidad@ensayo.test','Contabilidad de ensayo','owner') on conflict do nothing;
    set local crisdal.fixture_actor='${actor}';
    set local crisdal.fixture_date='${paymentDate}';
    ${readFileSync(path.join(import.meta.dirname, "seed.sql"), "utf8")}
    do $accounting$
    declare
      account uuid;
      receipt uuid;
    begin
      select id into strict account from public.crisdal_finance_accounts where title='Fotografía de ensayo · S/100';
      select id into strict receipt from public.crisdal_finance_movements where account_id=account and kind='receipt';
      perform public.crisdal_finance_voucher_write('${actor}',gen_random_uuid(),'voucher',
        ${json({
          ...normalized, currency: source.currency, issuerRuc: source.issuerRuc, date: source.date,
          documentType: source.documentType, documentNumber: source.documentNumber, customer: source.customer,
          amountMinor: source.amountMinor, description: source.description, sourceKind: "sunat_xml",
          igvMinor: source.igvMinor, discountMinor: source.discountMinor, taxBases: source.taxBases,
        })} || jsonb_build_object('accountId',account,'receiptId',receipt),'${hash}');
    end $accounting$;`;
  mkdirSync(output, { recursive: true });
  for (const currency of ["PEN", "USD"]) {
    const book = JSON.parse(sql(`begin; ${seed}
      select public.crisdal_finance_monthly_book('${actor}','${currency}','${issueDate}');
      rollback;`)) as MonthlyBook & { overflow: boolean };
    assert.equal(book.overflow, false);
    for (const rows of [book.movements, book.vouchers, book.accounts, book.purchases, book.reconciliation]) {
      assert(rows.every(row => row.currency === currency), "Mezcla de monedas");
    }
    if (currency === "PEN") {
      const expected = [10000, 49900, 69000, 119000, 169000];
      assert(expected.every(amount => book.accounts.some(row => row.total_minor === amount)), "Faltan importes de ensayo");
      const video = book.accounts.find(row => row.total_minor === 49900)!;
      assert.deepEqual(book.movements.filter(row => row.account_id === video.id && row.kind === "receipt")
        .map(row => row.amount_minor).sort((a, b) => a - b), [10000, 14950, 24950]);
      const payments = book.purchases.filter(row => row.type === "honorarium");
      assert.equal(payments.length, 2);
      assert.equal(payments.reduce((sum, row) => sum + row.paid_minor, 0), 10000);
      assert.equal(payments.filter(row => row.documented_minor === 10000).length, 1);
      assert.equal(payments.filter(row => row.documented_minor == null).length, 1);
      assert(book.movements.some(row => row.status === "voided"));
      assert(book.movements.some(row => row.kind === "refund"));
      const imported = book.vouchers.find(row => row.series === "EB01" && row.number === normalized.number)!;
      assert.equal(imported.document_number, "00000001");
      assert.equal(imported.issued_on, issueDate);
      const payment = book.movements.find(row => row.id === imported.receipt_id)!;
      assert.equal(payment.occurred_on, paymentDate);
      assert.equal(payment.reference, "QA-PLIN-TOTAL");
      assert.deepEqual([imported.igv_minor, imported.taxed_minor, imported.exempt_minor, imported.unaffected_minor], [null, null, null, null]);
      const explicitTax = book.vouchers.find(row => row.series === "EB01" && row.number === "69")!;
      assert.deepEqual([explicitTax.igv_minor, explicitTax.taxed_minor, explicitTax.exempt_minor, explicitTax.unaffected_minor], [0, 69000, null, 0]);
      writeFileSync(path.join(output, "compras-PEN.csv"), monthlyPurchases(book.purchases));
    } else {
      assert(book.accounts.some(row => row.total_minor === 25000));
    }
    const buffer = await monthlyWorkbook(book, month, currency);
    const files = unzipSync(buffer);
    const decoded = (name: string) => new TextDecoder().decode(files[name]);
    assert.equal(Object.keys(files).filter(name => /^xl\/worksheets\/sheet\d+\.xml$/.test(name)).length, 7);
    const whole = Object.keys(files).filter(name => name.endsWith(".xml")).map(decoded).join("");
    assert.doesNotMatch(whole, /<f[\s>]/);
    if (currency === "PEN") {
      assert.match(whole, />000101</);
      assert.match(whole, />10000000001</);
      assert.match(whole, />00000001</);
      assert.match(whole, />EB01-21</);
      assert.doesNotMatch(whole, />EB01-0021</);
      assert.match(decoded("xl/worksheets/sheet2.xml"), /<v>249\.5<\/v>/);
      const sheet = decoded("xl/worksheets/sheet4.xml");
      const importedRow = book.vouchers.findIndex(row => row.number === normalized.number) + 2;
      const explicitRow = book.vouchers.findIndex(row => row.number === "69") + 2;
      for (const column of ["L", "T", "U", "V"]) {
        assert.doesNotMatch(sheet, new RegExp(`<c r="${column}${importedRow}"[^>]*>\\s*<v>`));
      }
      for (const column of ["L", "V"]) {
        assert.match(sheet, new RegExp(`<c r="${column}${explicitRow}"[^>]*>\\s*<v>0</v>`));
      }
    }
    writeFileSync(path.join(output, `ensayo-${currency}.xlsx`), buffer);
    console.log(`XLSX ${currency} ${month} · 7 hojas verificadas`);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
