import assert from "node:assert/strict";
import test from "node:test";
import {financeReadOnly,restrictFinanceCapabilities} from "../app/lib/os/finance/write-mode";
import {CAPABILITIES,ROLE_CAPABILITIES} from "../app/lib/os/capabilities";

test("financial write freeze is explicit and malformed configuration fails closed",()=>{
  for(const value of [undefined,"","  ","0","false"," OFF "])assert.equal(financeReadOnly(value),false);
  for(const value of ["1","true","on","yes","unexpected"])assert.equal(financeReadOnly(value),true);
});

test("read-only removes financial writes for every role without affecting other capabilities",()=>{
  for(const capabilities of Object.values(ROLE_CAPABILITIES)){
    assert.deepEqual(restrictFinanceCapabilities(capabilities,false),capabilities);
    assert.deepEqual(restrictFinanceCapabilities(capabilities,true),capabilities.filter(c=>c!=="finance.write"));
  }
  assert.equal(restrictFinanceCapabilities(CAPABILITIES,true).includes("finance.read"),true);
  assert.equal(CAPABILITIES.includes("finance.write"),true);
});
