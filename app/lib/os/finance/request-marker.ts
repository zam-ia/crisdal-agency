export type FinanceRequestMarker = { requestId:string; combined:boolean };
export type FinanceRequestState = "pending" | "recorded" | "cancelled";
const legacyKey = "crisdal-finance-pending-v2";
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function financeRequestKey(actor:string) {
  return "crisdal-finance-pending-v3:" + actor;
}

export function parseRequestMarker(raw:string|null):FinanceRequestMarker|null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw);
    if (typeof value?.requestId === "string" && uuid.test(value.requestId) && typeof value.combined === "boolean") {
      return {requestId:value.requestId.toLowerCase(),combined:value.combined};
    }
  } catch {
    // Ignore invalid browser storage left by a prior version.
  }
  return null;
}

export function readFinanceRequest(actor:string) {
  return parseRequestMarker(localStorage.getItem(financeRequestKey(actor)));
}

export async function reserveFinanceRequest(actor:string,marker:FinanceRequestMarker) {
  const key = financeRequestKey(actor);
  if (!navigator.locks) throw new Error("Este navegador no puede coordinar guardados entre pestañas. Usa un navegador actualizado.");
  return navigator.locks.request(key, () => {
    const existing = readFinanceRequest(actor);
    if (existing && (existing.requestId!==marker.requestId || existing.combined!==marker.combined)) return existing;
    localStorage.setItem(key,JSON.stringify(marker));
    return null;
  });
}

export async function clearFinanceRequest(actor:string,marker:FinanceRequestMarker) {
  const key = financeRequestKey(actor);
  const clear = () => {
    const current = readFinanceRequest(actor);
    if (current?.requestId===marker.requestId && current.combined===marker.combined) localStorage.removeItem(key);
  };
  // Older browsers may still have a marker created by a compatible browser session.
  if (navigator.locks) await navigator.locks.request(key,clear); else clear();
  return readFinanceRequest(actor);
}

export async function restoreFinanceRequest(actor:string) {
  const old = parseRequestMarker(sessionStorage.getItem(legacyKey));
  if (old) {
    const other = await reserveFinanceRequest(actor,old);
    if (!other) sessionStorage.removeItem(legacyKey);
  }
  return readFinanceRequest(actor);
}
