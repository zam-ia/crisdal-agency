import { z } from "zod";
import { CAPABILITIES, ROLE_CODES, type Capability, type RoleCode } from "./capabilities";

export const ACCESS_MODES = ["delegate", "profile", "custom", "assigned"] as const;
export const ACCESS_LABELS = {
  legacy: "Rol existente", delegate: "Acceso total delegado", profile: "Perfil predefinido",
  custom: "Personalizado", assigned: "Solo trabajos asignados",
} as const;
export const USER_STATES = ["active", "pending", "disabled", "cancelled"] as const;
export const STATE_LABELS = {
  active: "Activo", pending: "Invitación pendiente", disabled: "Desactivado", cancelled: "Invitación cancelada",
} as const;

export const PERMISSION_GROUPS = [
  { label: "Clientes", options: [
    ["clients.read", "Consultar directorio de clientes"],
    ["clients.contacts", "Consultar contactos, notas e historial de clientes"],
    ["clients.write", "Crear, editar y gestionar el seguimiento"],
  ] },
  { label: "Cotizaciones", options: [["quotes.read", "Consultar cotizaciones y precios propuestos"],
    ["quotes.manage", "Preparar, editar, compartir y cerrar propuestas"],
    ["quotes.accept", "Registrar la aceptación con autorización financiera"]] },
  { label: "Agenda", options: [["calendar.read", "Consultar agenda general"], ["calendar.write", "Editar eventos y disponibilidad"]] },
  { label: "Producción", options: [["projects.read", "Consultar todos los proyectos"], ["projects.write", "Editar proyectos, tareas y asignaciones"]] },
  { label: "Trabajos asignados", options: [
    ["projects.assigned", "Consultar los proyectos asignados"],
    ["calendar.assigned", "Ver fecha, horario y ubicación autorizados"],
    ["projects.tasks.assigned", "Actualizar las tareas propias"],
  ] },
  { label: "Finanzas", options: [
    ["finance.read", "Consultar importes, movimientos y comprobantes"],
    ["finance.write", "Registrar, corregir, conciliar y anular movimientos"],
    ["finance.expense.record", "Registrar solo gastos fijos y generales sin consultar Finanzas"],
    ["finance.export", "Exportar reportes contables"],
  ] },
  { label: "Portafolio", options: [["portfolio.drafts", "Crear y editar textos de sus borradores"],
    ["portfolio.manage", "Administración completa y publicación autorizada"]] },
  { label: "Paquetes", options: [["packages.read", "Consultar paquetes y precios"], ["packages.write", "Editar paquetes y precios"]] },
  { label: "Web pública", options: [["promotions.manage", "Gestionar promociones"]] },
  { label: "Usuarios y auditoría", options: [["users.manage", "Gestionar colaboradores subordinados"], ["audit.read", "Consultar historial de cambios de acceso"]] },
] as const satisfies ReadonlyArray<{ label: string; options: ReadonlyArray<readonly [Capability, string]> }>;

const assigned = ["projects.assigned", "calendar.assigned", "projects.tasks.assigned"] as const;
const administrative = ["clients.read", "clients.contacts", "clients.write", "calendar.read", "calendar.write", "quotes.read", "quotes.manage"] as const;
export const ACCESS_PROFILES = [
  { key: "administrator", label: "Administrador general", role: "administration", caps: [...administrative, "projects.read", "projects.write", "packages.read", "promotions.manage"] },
  { key: "manager", label: "Gerente", role: "administration", caps: ["clients.read", "calendar.read", "projects.read", "quotes.read"] },
  { key: "assistant", label: "Asistente administrativo", role: "administration", caps: administrative },
  { key: "sales", label: "Asesor comercial", role: "commercial", caps: ["clients.read", "clients.contacts", "clients.write", "calendar.read", "packages.read", "quotes.read", "quotes.manage"] },
  { key: "coordinator", label: "Coordinador de producción", role: "production", caps: ["projects.read", "projects.write", "calendar.read", "calendar.write"] },
  { key: "photographer", label: "Fotógrafo", role: "production", caps: assigned },
  { key: "filmmaker", label: "Filmmaker", role: "production", caps: assigned },
  { key: "editor", label: "Editor audiovisual", role: "production", caps: ["projects.assigned", "projects.tasks.assigned"] },
  { key: "accountant", label: "Contador", role: "finance", caps: ["finance.read", "finance.export"] },
] as const satisfies ReadonlyArray<{ key: string; label: string; role: RoleCode; caps: readonly Capability[] }>;

export const DELEGATED_CAPS = CAPABILITIES.filter(cap =>
  !assigned.includes(cap as typeof assigned[number]) && !["site.manage", "audit.read", "users.manage"].includes(cap));
export const SCOPED_CAPS: readonly Capability[] = assigned;
const PREREQUISITES: Partial<Record<Capability, Capability>> = {
  "clients.write": "clients.contacts", "clients.contacts": "clients.read", "calendar.write": "calendar.read", "projects.write": "projects.read",
  "packages.write": "packages.read", "finance.write": "finance.read", "finance.export": "finance.read",
  "calendar.assigned": "projects.assigned", "projects.tasks.assigned": "projects.assigned",
  "quotes.manage": "quotes.read", "quotes.accept": "quotes.manage", "audit.read": "users.manage",
};
export function permissionPrerequisites(capability: Capability): Capability[] {
  if (capability === "quotes.accept") return ["quotes.manage", "finance.write"];
  const parent = PREREQUISITES[capability];
  return parent ? [parent] : [];
}

export const userAccessFields = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.email().max(254).transform(value => value.toLowerCase()),
  position: z.string().trim().max(120),
  phone: z.string().trim().max(32).regex(/^(?:\+?[0-9 ().-]{7,32})?$/),
  collaboratorType: z.enum(["internal", "external"]),
  role: z.enum(ROLE_CODES).exclude(["owner"]),
  mode: z.enum(ACCESS_MODES),
  profile: z.string().max(32).nullable(),
  capabilities: z.array(z.enum(CAPABILITIES)).max(CAPABILITIES.length),
});
export type UserAccessFields = z.infer<typeof userAccessFields>;
export function hasValidAccess(input: UserAccessFields) {
  const caps = new Set(input.capabilities);
  if (input.mode === "assigned" && (!caps.has("projects.assigned") || [...caps].some(cap => !SCOPED_CAPS.includes(cap)))) return false;
  if (input.mode !== "assigned" && SCOPED_CAPS.some(cap => caps.has(cap))) return false;
  return [...caps].every(cap => permissionPrerequisites(cap).every(parent => caps.has(parent)));
}

export const directoryUserSchema = userAccessFields.omit({ role: true, mode: true }).extend({
  name: z.string().min(1).max(120),
  role: z.enum(ROLE_CODES),
  mode: z.enum(["legacy", ...ACCESS_MODES]),
  id: z.uuid(), state: z.enum(USER_STATES), mailState: z.enum(["none", "sending", "sent", "failed"]),
  revision: z.number().int(), manageable: z.boolean(), lastLogin: z.string().nullable(), sessions: z.number().int(),
});
export type DirectoryUser = z.infer<typeof directoryUserSchema>;
export const directorySchema = z.object({
  users: z.array(directoryUserSchema), total: z.number(), active: z.number(), pending: z.number(),
  disabled: z.number(), filtered: z.number(),
});
export type UserDirectory = z.infer<typeof directorySchema>;
export type AccessHistory = { id: string; action: string; at: string; by: string | null; metadata: {
  role?: string; granted?: string[]; revoked?: string[]; result?: string;
} };
