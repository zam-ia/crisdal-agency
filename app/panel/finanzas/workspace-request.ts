export async function financeWorkspace<T>(payload: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch("/api/panel/finance/workspace", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload), cache: "no-store", signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? "No se pudo consultar Finanzas.");
  return result as T;
}
