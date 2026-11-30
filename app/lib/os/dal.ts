import "server-only";

import { redirect } from "next/navigation";
import { createOsAuthRepository } from "./auth-repository";
import { resolveSession, sessionCan } from "./auth-service";
import { createOsSupabaseAuthClient } from "./supabase-auth";
import type { Capability } from "./capabilities";
import { financeReadOnly, restrictFinanceCapabilities } from "./finance/write-mode";

export async function getPanelSession() {
  try {
    const client = await createOsSupabaseAuthClient();
    const { data, error } = await client.auth.getClaims();
    if (error) return null;
    const providerSessionId = data?.claims?.session_id;
    const authUserId = data?.claims?.sub;
    if (typeof providerSessionId !== "string" || typeof authUserId !== "string") {
      return null;
    }

    const session = await resolveSession({
      providerSessionId,
      repository: createOsAuthRepository(),
    });
    if (!session || session.authUserId !== authUserId) return null;
    return {
      ...session,
      capabilities: restrictFinanceCapabilities(session.capabilities, financeReadOnly(process.env.CRISDAL_FINANCE_READ_ONLY)),
    };
  } catch {
    return null;
  }
}

export async function requirePanelSession(required?: Capability) {
  const session = await getPanelSession();
  if (!session) redirect("/panel/login");
  if (required && !sessionCan(session, required)) {
    redirect("/panel?error=sin-permiso");
  }
  return session;
}

export async function listPanelUsers() {
  await requirePanelSession("users.manage");
  return createOsAuthRepository().listUsers();
}
