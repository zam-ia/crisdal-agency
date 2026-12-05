import "server-only";

import { getSupabaseAdmin } from "../supabase-admin";
import { z } from "zod";
import { CAPABILITIES } from "./capabilities";
import { osSessionRowSchema, osUserRowSchema } from "./domain-schemas";
import type {
  AuditInput,
  LoginAttemptContext,
  LoginContext,
  OsAuthRepository,
  OsSessionRecord,
  OsUserRecord,
} from "./auth-types";

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const resolvedSessionSchema = osSessionRowSchema.omit({ user_id: true }).extend({
  user: osUserRowSchema,
  capabilities: z.array(z.enum(CAPABILITIES)),
});

function mapUser(row: unknown): OsUserRecord {
  const role = z.object({ role_code: z.string(), access_role: z.string().nullable().optional() }).passthrough().parse(row);
  const parsed = osUserRowSchema.parse({ ...role, role_code: role.access_role ?? role.role_code });
  return {
    id: parsed.id,
    authUserId: parsed.auth_user_id,
    email: parsed.email,
    displayName: parsed.display_name,
    role: parsed.role_code,
    active: parsed.active,
  };
}

export class SupabaseOsAuthRepository implements OsAuthRepository {
  private readonly db = getSupabaseAdmin();

  async isLoginBlocked(emailHash: string, ipHash: string, now: Date) {
    const since = new Date(now.getTime() - LOGIN_WINDOW_MS).toISOString();
    const { count, error } = await this.db
      .from("crisdal_os_login_attempts")
      .select("id", { count: "exact", head: true })
      .eq("success", false)
      .gte("attempted_at", since)
      .or(`email_hash.eq.${emailHash},ip_hash.eq.${ipHash}`);
    if (error) throw error;
    return (count || 0) >= MAX_FAILED_ATTEMPTS;
  }

  async recordLoginAttempt(
    context: LoginAttemptContext,
    success: boolean,
    now: Date,
  ) {
    const { error } = await this.db.from("crisdal_os_login_attempts").insert({
      email_hash: context.emailHash,
      ip_hash: context.ipHash,
      success,
      request_id: context.requestId,
      user_agent: context.userAgent.slice(0, 500),
      attempted_at: now.toISOString(),
    });
    if (error) throw error;
  }

  async findActiveUserByAuthId(authUserId: string) {
    const { data, error } = await this.db
      .from("crisdal_os_users")
      .select("id,auth_user_id,email,display_name,role_code,access_role,active")
      .eq("auth_user_id", authUserId)
      .eq("active", true)
      .maybeSingle();
    if (error) throw error;
    return data ? mapUser(data) : null;
  }

  async createSession(
    userId: string,
    providerSessionId: string,
    expiresAt: Date,
    context: LoginContext,
  ) {
    const { data, error } = await this.db.rpc("crisdal_access_start_session", {
      p_user: userId,
      p_provider_session: providerSessionId,
      p_expires_at: expiresAt.toISOString(),
      p_ip: context.ipHash,
      p_agent: context.userAgent,
    });
    if (error) throw error;
    if (data !== true) throw new Error("El perfil ya no está autorizado.");
    const session = await this.findSession(providerSessionId);
    if (!session) throw new Error("No se pudo confirmar la sesión creada.");
    return session;
  }

  async findSession(providerSessionId: string): Promise<OsSessionRecord | null> {
    const { data, error } = await this.db.rpc("crisdal_access_session", { p_provider_session: providerSessionId });
    if (error) throw error;
    if (!data) return null;
    const parsed = resolvedSessionSchema.parse(data);
    return {
      id: parsed.id,
      providerSessionId: parsed.provider_session_id,
      user: mapUser(parsed.user),
      capabilities: parsed.capabilities,
      expiresAt: new Date(parsed.expires_at),
      revokedAt: parsed.revoked_at ? new Date(parsed.revoked_at) : null,
    };
  }

  async revokeSession(providerSessionId: string, revokedAt: Date) {
    const { error } = await this.db
      .from("crisdal_os_sessions")
      .update({ revoked_at: revokedAt.toISOString() })
      .eq("provider_session_id", providerSessionId)
      .is("revoked_at", null);
    if (error) throw error;
  }

  async writeAudit(input: AuditInput) {
    const { error } = await this.db.from("crisdal_os_audit_events").insert({
      actor_user_id: input.actorUserId || null,
      action: input.action,
      entity_type: input.entityType,
      entity_id: input.entityId || null,
      request_id: input.requestId,
      ip_hash: input.ipHash,
      metadata: input.metadata || {},
    });
    if (error) throw error;
  }

  async listUsers() {
    const { data, error } = await this.db
      .from("crisdal_os_users")
      .select("id,auth_user_id,email,display_name,role_code,access_role,active")
      .not("auth_user_id", "is", null)
      .order("display_name");
    if (error) throw error;
    return (data || []).map(mapUser);
  }
}

export function createOsAuthRepository() {
  return new SupabaseOsAuthRepository();
}
