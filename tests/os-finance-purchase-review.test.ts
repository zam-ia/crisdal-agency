import assert from "node:assert/strict";
import test from "node:test";
import {purchaseReviewIssue,purchaseIdentity,type PurchaseReviewInput} from "../app/lib/os/finance/purchase-review";
import {purchaseRows,type PurchaseExportRow} from "../app/lib/os/finance/monthly-export";

const formal:PurchaseReviewInput={documentType:"honorarium",reviewStatus:"reviewed",supplier:"Proveedor QA",
  date:"2025-04-12",amountMinor:15000,taxId:"10000000001",series:"E001",number:"0009"};

test("internal review requires literal fields, preserves zero and allows incomplete pending records",()=>{
  assert.equal(purchaseReviewIssue(formal),null);
  assert.equal(purchaseReviewIssue({...formal,amountMinor:0}),null);
  for(const patch of [{date:null},{amountMinor:null},{supplier:" "},{taxId:null},{series:null},{number:null},{documentType:"pending"}]){
    assert(purchaseReviewIssue({...formal,...patch}));
    assert.equal(purchaseReviewIssue({...formal,...patch,reviewStatus:"needs_review"}),null);
  }
});
test("identity normalizes case, outer whitespace and numeric correlatives, not different issuers or types",()=>{
  const key=purchaseIdentity(formal);
  assert(key);
  assert.equal(purchaseIdentity({...formal,series:" e001 ",number:"9"}),key);
  assert.notEqual(purchaseIdentity({...formal,taxId:"10000000002"}),key);
  assert.notEqual(purchaseIdentity({...formal,documentType:"invoice"}),key);
  assert.equal(purchaseIdentity({...formal,series:null}),null);
});
test("export flags repeated identities but never changes source amounts or cash",()=>{
  const row:PurchaseExportRow={expense_id:"qa-1",supplier_name:"Proveedor QA",type:"honorarium",series:"E001",number:"0009",
    issued_on:"2025-04-12",tax_id:"10000000001",documented_minor:15000,review_status:"reviewed",currency:"PEN",
    occurred_on:"2025-04-13",paid_minor:7500,movement_status:"posted"};
  const [,a,b,c]=purchaseRows([row,{...row,expense_id:"qa-2",series:"e001",number:"9"},{...row,expense_id:"qa-3",number:null}]);
  assert.match(String(a.at(-1)),/Identidad repetida/);
  assert.match(String(b.at(-1)),/Identidad repetida/);
  assert.match(String(c.at(-1)),/no comprobable/);
  assert.equal(a[8],150);assert.equal(b[8],150);assert.equal(a[11],75);assert.equal(b[11],75);
});
