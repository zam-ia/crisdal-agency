import "server-only";

import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { getSupabaseAdmin } from "../supabase-admin";

export function isolatedAccessAuth() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new Error("Auth unavailable");
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } });
}

export function accessEmailDestination() {
  const value = process.env.CRISDAL_OS_ACCESS_ORIGIN?.trim();
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = process.env.NODE_ENV !== "production" && url.origin === "http://127.0.0.1:3000";
    if ((url.protocol !== "https:" && !local) || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return new URL("/panel/activar", url).href;
  } catch {
    return null;
  }
}

export async function provisionAccessIdentity(id: string, email: string) {
  const { error } = await getSupabaseAdmin().auth.admin.createUser({
    email, password: randomBytes(32).toString("base64url"),
    email_confirm: false, app_metadata: { crisdal_access_id: id },
  });
  return !error;
}

export async function confirmManagerPassword(expectedId: string, email: string, password: string) {
  const client = isolatedAccessAuth();
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.session) return false;
  const matches = data.user?.id === expectedId;
  const result = await client.auth.signOut({ scope: "local" });
  return matches && !result.error;
}

export async function sendAccessEmail(email: string, redirectTo: string) {
  const { error } = await isolatedAccessAuth().auth.resetPasswordForEmail(email, { redirectTo });
  return !error;
}
