import assert from "node:assert/strict";
import test from "node:test";
import { ACCESS_PROFILES, DELEGATED_CAPS, hasValidAccess, type UserAccessFields } from "../app/lib/os/user-access";

const fields: UserAccessFields = {
  name: "Usuario sintético", email: "usuario@ensayo.test", position: "", phone: "",
  collaboratorType: "internal", role: "administration", mode: "custom", profile: null, capabilities: [],
};

test("el alcance asignado es explícito y no se puede mezclar con lectura global", () => {
  assert.equal(hasValidAccess({ ...fields, mode: "assigned", capabilities: ["projects.assigned", "calendar.assigned"] }), true);
  assert.equal(hasValidAccess({ ...fields, mode: "assigned", capabilities: ["projects.assigned", "finance.read"] }), false);
  assert.equal(hasValidAccess({ ...fields, mode: "assigned", capabilities: ["projects.tasks.assigned"] }), false);
  assert.equal(hasValidAccess({ ...fields, capabilities: ["projects.assigned"] }), false);
});

test("contador consulta y exporta, y el acceso delegado excluye privilegios críticos por defecto", () => {
  const accounting = ACCESS_PROFILES.find(profile => profile.key === "accountant")!;
  assert.deepEqual(accounting.caps, ["finance.read", "finance.export"]);
  assert.equal(DELEGATED_CAPS.includes("audit.read"), false);
  assert.equal(DELEGATED_CAPS.includes("users.manage"), false);
  assert.equal(hasValidAccess({ ...fields, capabilities: [...DELEGATED_CAPS], mode: "delegate" }), true);
});

test("gastos aislados no necesitan leer el libro y aceptar cotizaciones conserva sus dependencias", () => {
  assert.equal(hasValidAccess({ ...fields, capabilities: ["finance.expense.record"] }), true);
  assert.equal(hasValidAccess({ ...fields, capabilities: ["finance.export"] }), false);
  assert.equal(hasValidAccess({ ...fields, capabilities: ["quotes.read", "quotes.manage", "quotes.accept"] }), false);
  assert.equal(hasValidAccess({ ...fields, capabilities: ["quotes.read", "quotes.manage", "quotes.accept", "finance.read", "finance.write"] }), true);
});
