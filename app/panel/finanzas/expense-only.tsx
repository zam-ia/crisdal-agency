"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CURRENCIES, limaDate, parseMoney } from "../../lib/os/finance/operations";
import { expenseOptions, EXPENSE_CATEGORIES } from "../../lib/os/finance/expense-categories";
import { clearFinanceRequest, financeBrowserIssue, readFinanceRequest, reserveFinanceRequest, restoreFinanceRequest,
  financeRequestKey, type FinanceRequestMarker } from "../../lib/os/finance/request-marker";
import styles from "../usuarios/users.module.css";

const payments = [
  ["cash", "Efectivo"], ["transfer", "Transferencia"], ["yape", "Yape"], ["plin", "Plin"], ["card", "Tarjeta"], ["other", "Otro"],
] as const;

export function ExpenseOnly({ actor, writable }: { actor: string; writable: boolean }) {
  const [kind, setKind] = useState<"other" | "fixed">("other");
  const [browserIssue, setBrowserIssue] = useState("");
  const [marker, setMarker] = useState<FinanceRequestMarker | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const form = useRef<HTMLFormElement>(null);
  const inFlight = useRef(false);
  useEffect(() => {
    let mounted = true;
    void Promise.resolve().then(async () => {
      const issue = financeBrowserIssue();
      const current = await restoreFinanceRequest(actor).catch(() => null);
      if (mounted) {
        setBrowserIssue(issue ?? "");
        setMarker(current);
        setReady(true);
      }
    });
    const sync = (event: StorageEvent) => {
      if (event.key !== financeRequestKey(actor)) return;
      try { setMarker(readFinanceRequest(actor)); } catch { /* The next action checks browser support. */ }
    };
    window.addEventListener("storage", sync);
    return () => { mounted = false; window.removeEventListener("storage", sync); };
  }, [actor]);

  async function command(payload: object, request: FinanceRequestMarker) {
    const response = await fetch("/api/panel/finance/expense", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, requestId: request.requestId }) });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "No se confirmó el guardado.");
    if (result.state === "recorded" || result.state === "cancelled") {
      setMarker(await clearFinanceRequest(actor, request));
      form.current?.reset();
      setNotice(result.state === "recorded" ? "Gasto registrado." : "Intento cerrado. Puedes volver a registrar el gasto.");
    } else setNotice("Todavía no hay un resultado confirmado. Verifica otra vez o cierra el intento.");
  }

  async function run(operation: () => Promise<void>) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setError(""); setNotice("");
    try { await operation(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "No se confirmó el guardado."); }
    finally { inFlight.current = false; setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready || busy || marker || browserIssue || !writable) return;
    const data = new FormData(event.currentTarget);
    void run(async () => {
      const amountMinor = parseMoney(String(data.get("amount")));
      if (!amountMinor) throw new Error("El importe debe ser mayor a cero.");
      const request = { requestId: crypto.randomUUID(), combined: false };
      const existing = await reserveFinanceRequest(actor, request);
      setMarker(existing ?? request);
      if (existing) return;
      await command({
        action: "record", amountMinor, currency: data.get("currency"), date: data.get("date"), method: data.get("method"),
        expenseClass: kind, expenseCategory: data.get("category"), description: data.get("description"), reference: data.get("reference"),
      }, request);
    });
  }

  return <div className={styles.page}>
    <header className={styles.hero}><div><h1>Registrar gasto</h1><p>Registra gastos fijos o generales de la agencia.</p></div></header>
    {browserIssue && <p role="alert" className={styles.error}>{browserIssue}</p>}
    {!writable && <p role="status" className={styles.notice}>Finanzas está temporalmente en modo de solo lectura.</p>}
    {notice && <p role="status" className={styles.notice}>{notice}</p>}{error && <p role="alert" className={styles.error}>{error}</p>}
    {marker && <section className={styles.surface}>
      <p>Hay un guardado pendiente de verificar.</p>
      {!marker.combined && <div className={styles.actions}>
        <button type="button" disabled={busy} onClick={() => void run(() => command({ action: "status" }, marker))}>Verificar guardado</button>
        <button type="button" disabled={busy || !writable} onClick={() => {
          if (window.confirm("¿Cerrar el intento solo si todavía no se guardó?")) void run(() => command({ action: "close" }, marker));
        }}>Cerrar intento pendiente</button>
      </div>}
    </section>}
    <form className={styles.surface} ref={form} onSubmit={submit}>
      <fieldset disabled={!ready || !writable || busy || Boolean(marker || browserIssue)} className={styles.group}>
        <div className={styles.grid}>
          <label>Importe<input required name="amount" inputMode="decimal" placeholder="0.00" maxLength={15} /></label>
          <label>Moneda<select name="currency">{CURRENCIES.map(value => <option key={value}>{value}</option>)}</select></label>
          <label>Fecha del gasto<input type="date" name="date" required defaultValue={limaDate()} max={limaDate()} /></label>
          <label>Medio de pago<select name="method">{payments.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
          <label>Destino<select value={kind} onChange={event => setKind(event.target.value as typeof kind)}><option value="other">General</option><option value="fixed">Fijo</option></select></label>
          <label>Categoría<select key={kind} name="category">{expenseOptions[kind].map(id => <option key={id} value={id}>{EXPENSE_CATEGORIES[id]}</option>)}</select></label>
        </div>
        <label>Concepto<input required name="description" maxLength={240} /></label>
        <label>Referencia opcional<input name="reference" maxLength={160} /></label>
        <button type="submit" className={styles.primary}>{busy ? "Guardando…" : "Guardar gasto"}</button>
      </fieldset>
    </form>
  </div>;
}
