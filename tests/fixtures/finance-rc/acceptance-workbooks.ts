import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { unzipSync } from "fflate";
import { monthlyWorkbook, type MonthlyBook } from "../../../app/lib/os/finance/monthly-workbook";
import { monthlyPurchases } from "../../../app/lib/os/finance/monthly-export";
import { limaDate } from "../../../app/lib/os/finance/operations";

const actor = "00a00000-0000-4000-8000-000000000001";
const auth = "00a00000-0000-4000-8000-000000000002";
const month = limaDate().slice(0, 7);
const output = process.env.FINANCE_CAPTURE_DIR || path.join(tmpdir(), "crisdal-consolidation-workbooks");

function sql(input: string) {
  const response = spawnSync(process.env.FINANCE_PSQL || "psql", [
    "-X", "-Atq", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-p", "55482", "-U", "postgres",
    "-d", "crisdal_finance_rc_staging",
  ], { input, encoding: "utf8", windowsHide: true });
  assert.equal(response.status, 0, response.stderr || String(response.error));
  return response.stdout.trim();
}

async function main() {
  sql(`insert into auth.users(id) values('${auth}') on conflict do nothing;
    insert into public.crisdal_os_users(id,auth_user_id,email,display_name,role_code)
      values('${actor}','${auth}','contabilidad@ensayo.test','Contabilidad de ensayo','owner') on conflict do nothing;
    select set_config('crisdal.fixture_actor','${actor}',false);
    ${readFileSync(path.join(import.meta.dirname, "seed.sql"), "utf8")}`);
  mkdirSync(output, { recursive: true });
  for (const currency of ["PEN", "USD"]) {
    const book = JSON.parse(sql(`select public.crisdal_finance_monthly_book('${actor}','${currency}','${month}-01');`)) as MonthlyBook & { overflow: boolean };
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
      assert.match(decoded("xl/worksheets/sheet2.xml"), /<v>249\.5<\/v>/);
    }
    writeFileSync(path.join(output, `ensayo-${currency}.xlsx`), buffer);
    console.log(`XLSX ${currency} ${month} · 7 hojas verificadas`);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
