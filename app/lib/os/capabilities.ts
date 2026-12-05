export const ROLE_CODES = [
  "owner",
  "administration",
  "production",
  "finance",
  "commercial",
] as const;

export type RoleCode = (typeof ROLE_CODES)[number];

export const CAPABILITIES = [
  "clients.read",
  "clients.write",
  "clients.contacts",
  "calendar.read",
  "calendar.write",
  "projects.read",
  "projects.write",
  "finance.read",
  "finance.write",
  "packages.read",
  "packages.write",
  "quotes.manage",
  "portfolio.manage",
  "promotions.manage",
  "site.manage",
  "users.manage",
  "projects.assigned",
  "projects.tasks.assigned",
  "calendar.assigned",
  "finance.export",
  "finance.expense.record",
  "audit.read",
  "quotes.read",
  "quotes.accept",
  "portfolio.drafts",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

const allCapabilities = new Set<Capability>(CAPABILITIES);

export const ROLE_CAPABILITIES: Record<RoleCode, readonly Capability[]> = {
  owner: CAPABILITIES,
  administration: [
    "clients.read",
    "clients.write",
    "clients.contacts",
    "calendar.read",
    "calendar.write",
    "projects.read",
    "projects.write",
    "packages.read",
    "quotes.manage",
    "quotes.read",
    "site.manage",
    "promotions.manage",
  ],
  production: [
    "calendar.read",
    "projects.read",
    "projects.write",
    "packages.read",
  ],
  finance: [
    "clients.read",
    "clients.contacts",
    "finance.read",
    "finance.write",
    "finance.export",
    "quotes.manage",
    "quotes.read",
    "quotes.accept",
  ],
  commercial: [
    "clients.read",
    "clients.write",
    "clients.contacts",
    "calendar.read",
    "packages.read",
    "quotes.manage",
    "quotes.read",
    "portfolio.manage",
    "promotions.manage",
  ],
};

export function isRoleCode(value: string): value is RoleCode {
  return ROLE_CODES.includes(value as RoleCode);
}

export function isCapability(value: string): value is Capability {
  return allCapabilities.has(value as Capability);
}

export function capabilitiesForRole(role: RoleCode): readonly Capability[] {
  return ROLE_CAPABILITIES[role];
}

export function hasCapability(
  capabilities: readonly Capability[],
  required: Capability,
) {
  return capabilities.includes(required);
}

export function canAccessUserRecord(
  viewerUserId: string,
  targetUserId: string,
  capabilities: readonly Capability[],
) {
  return viewerUserId === targetUserId || hasCapability(capabilities, "users.manage");
}

export const ROLE_LABELS: Record<RoleCode, string> = {
  owner: "Propietario",
  administration: "Administración",
  production: "Producción",
  finance: "Finanzas",
  commercial: "Comercial",
};
