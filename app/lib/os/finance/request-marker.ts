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

export function financeBrowserIssue(browser:Pick<Window,"isSecureContext"|"navigator"|"crypto"|"localStorage">=window){
  if(!browser.isSecureContext)return "Guardar requiere una conexión segura. Abre Finanzas mediante HTTPS.";
  if(typeof browser.navigator.locks?.request!=="function"||typeof browser.crypto?.randomUUID!=="function"){
    return "Este navegador no puede proteger los guardados entre pestañas. Actualiza el navegador para registrar cambios.";
  }
  try{browser.localStorage.getItem(legacyKey);}
  catch{return "El almacenamiento del sitio está bloqueado. Habilítalo para registrar cambios.";}
  return null;
}

export async function reserveFinanceRequest(actor:string,marker:FinanceRequestMarker) {
  const key = financeRequestKey(actor);
  const blocked=financeBrowserIssue();
  if (blocked) throw new Error(blocked);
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
  // Clearing without the lock could discard another tab's newer attempt.
  if (typeof navigator.locks?.request==="function") await navigator.locks.request(key,clear);
  return readFinanceRequest(actor);
}

export async function restoreFinanceRequest(actor:string) {
  const old = parseRequestMarker(sessionStorage.getItem(legacyKey));
  if (old&&!financeBrowserIssue()) {
    const other = await reserveFinanceRequest(actor,old);
    if (!other) sessionStorage.removeItem(legacyKey);
  }
  return readFinanceRequest(actor);
}
