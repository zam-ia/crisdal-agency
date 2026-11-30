"use client";

import { useEffect, useState } from "react";
import { DOCUMENT_LABELS, suggestedInstallments, type AccountResults, type FinanceContext, type ReceiptResults, type WorkspaceAccount } from "../../lib/os/finance/workspace";
import { formatMoney, parseMoney, type FinanceMovement } from "../../lib/os/finance/operations";
import { financeWorkspace } from "./workspace-request";
import styles from "./finance.module.css";

type Currency = "PEN" | "USD";
const moneyInput = (minor: number) => (minor / 100).toFixed(2);
const emptyAccounts: AccountResults = { accounts: [], total: 0 };
const emptyReceipts: ReceiptResults = { receipts: [], total: 0 };

export function useRemoteList<T>(payload: object|null, initial: T, revision: number) {
  const key = JSON.stringify(payload);
  const [state, setState] = useState<{ key: string; result: T; error: string }>();
  useEffect(() => {
    if(key==="null")return;
    const abort = new AbortController();
    const timer = setTimeout(() => {
      void financeWorkspace<T>(JSON.parse(key), abort.signal).then(
        result => { if (!abort.signal.aborted) setState({ key, result, error: "" }); },
        error => { if (!abort.signal.aborted) setState({ key, result: initial, error: error.message }); },
      );
    }, 225);
    return () => { clearTimeout(timer); abort.abort(); };
  }, [key, initial, revision]);
  return { list: state?.key === key ? state.result : initial, loading: key!=="null"&&state?.key !== key, error: state?.key === key ? state.error : "" };
}

type AccountPickerProps = {
  currency?: Currency;
  context?: FinanceContext;
  value: string;
  fallback?: WorkspaceAccount;
  required?: boolean;
  revision: number;
  onSelect: (value: string, account?: WorkspaceAccount) => void;
};

export function AccountPicker({ currency, context, value, fallback, required, revision, onSelect }: AccountPickerProps) {
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const { list, loading, error } = useRemoteList({ action: "accounts", currency, ...context, q, offset }, emptyAccounts, revision + retry);
  const selected = value ? list.accounts.find(account => account.id === value) ?? fallback : undefined;
  return <div className={styles.picker + " " + styles.full}>
    <div className={styles.inlineTax}>
      <label>Buscar contrato <input type="search" placeholder="Cliente, servicio o fecha AAAA-MM-DD" value={q} maxLength={100} onChange={e => { setQ(e.target.value); setOffset(0); }}/></label>
      <label>Contrato o evento {required ? "" : "(opcional)"}
        <select name="accountId" value={value} required={required} onChange={e => onSelect(e.target.value, list.accounts.find(account => account.id === e.target.value))}>
          <option value="">{required ? "Selecciona el contrato" : "Sin vincular"}</option>
          {value && !list.accounts.some(account => account.id === value) && <option value={value}>{selected ? selected.customer + " · " + selected.title : "Contrato seleccionado"}</option>}
          {list.accounts.map(account => <option key={account.id} value={account.id}>{account.customer} · {account.title} ({account.currency})</option>)}
        </select>
      </label>
    </div>
    {error ? <p role="alert">{error} <button type="button" onClick={() => setRetry(n => n + 1)}>Reintentar búsqueda</button></p> :
      <p aria-live="polite">{loading ? "Buscando contratos…" : list.total ? (offset + 1) + "–" + Math.min(offset + 20, list.total) + " de " + list.total : "Sin contratos para esta consulta."}</p>}
    {list.total > 20 && <div className={styles.pagination}>
      <button type="button" disabled={!offset} onClick={() => setOffset(n => n - 20)}>Anteriores</button>
      <button type="button" disabled={offset + 20 >= list.total} onClick={() => setOffset(n => n + 20)}>Siguientes</button>
    </div>}
    {selected && <p>{selected.customer} · {selected.title} · Saldo actual {formatMoney(selected.pending_minor, selected.currency)}.</p>}
  </div>;
}

export function ReceiptPicker({ account, linked, voucherReceipt, currency, revision }: {
  account: string; linked?: FinanceMovement; voucherReceipt?: string | null; currency: Currency; revision: number;
}) {
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState(linked?.id ?? voucherReceipt ?? "");
  const { list, loading, error } = useRemoteList({ action: "receipts", account, q, offset }, emptyReceipts, revision);
  return <div className={styles.picker + " " + styles.full}>
    <div className={styles.inlineTax}>
      <label>Buscar cobro <input type="search" placeholder="Fecha, referencia o concepto" value={q} maxLength={100} onChange={e => { setQ(e.target.value); setOffset(0); }}/></label>
      <label>Cobro vigente del contrato (opcional)
        <select name="receiptId" value={selected} onChange={e => setSelected(e.target.value)}>
          <option value="">Sin vincular</option>
          {selected && !list.receipts.some(item => item.id === selected) && <option value={selected}>{linked?.id === selected ? "Cobro de origen · " + formatMoney(linked.amount_minor, currency) : "Cobro vinculado seleccionado"}</option>}
          {list.receipts.map(item => <option key={item.id} value={item.id}>{item.occurred_on} · {formatMoney(item.amount_minor, currency)} · {item.description}</option>)}
        </select>
      </label>
    </div>
    <p role={error ? "alert" : "status"}>{error || (loading ? "Buscando cobros…" : "Coinciden por contrato y moneda. Compara fecha e importe antes de vincular.")}</p>
    {list.total > 20 && <div className={styles.pagination}>
      <button type="button" disabled={!offset} onClick={() => setOffset(n => n - 20)}>Anteriores</button>
      <button type="button" disabled={offset + 20 >= list.total} onClick={() => setOffset(n => n + 20)}>Siguientes</button>
    </div>}
  </div>;
}

export function AccountDirectory({ currency, context, revision, children, embedded=false }: {
  currency?: Currency; context?: FinanceContext; revision: number; children: (account: WorkspaceAccount) => React.ReactNode; embedded?:boolean;
}) {
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [retry, setRetry] = useState(0);
  const { list, loading, error } = useRemoteList({ action: "accounts", currency, ...context, q, offset }, emptyAccounts, revision + retry);
  return <div className={styles.directory}>
    {!embedded&&<label>Buscar por cobrar<input type="search" value={q} maxLength={100} placeholder="Cliente, servicio o fecha" onChange={e => { setQ(e.target.value); setOffset(0); }}/></label>}
    <p role={error ? "alert" : "status"}>{error || (loading ? "Buscando…" : list.total + " contratos encontrados")}</p>
    {error && <button type="button" onClick={() => setRetry(n => n + 1)}>Reintentar</button>}
    {list.accounts.map(account => <article className={styles.balanceCard} key={account.id}>
      <div><strong>{account.title}</strong><span>{account.customer} · {account.contracted_on}</span>
        {account.event_date && <span>Evento {account.event_date}</span>}
        {account.document_status && <span className={styles.documentStatus}>{DOCUMENT_LABELS[account.document_status]}</span>}
      </div>
      <dl>
        <div><dt>Contratado</dt><dd>{formatMoney(account.total_minor, account.currency)}</dd></div>
        <div><dt>Cobrado neto</dt><dd>{formatMoney(account.received_minor - account.refunded_minor, account.currency)}</dd></div>
        <div><dt>Saldo actual</dt><dd>{formatMoney(account.pending_minor, account.currency)}</dd></div>
        <div><dt>Costos directos pagados</dt><dd>{formatMoney(account.direct_cost_minor, account.currency)}</dd></div>
        <div><dt>Contribución estimada</dt><dd>{formatMoney(account.total_minor - account.direct_cost_minor, account.currency)}</dd></div>
        <div><dt>Flujo del contrato</dt><dd>{formatMoney(account.received_minor - account.refunded_minor - account.direct_cost_minor, account.currency)}</dd></div>
        <div><dt>Vencimiento confirmado pendiente</dt><dd>{account.next_due_on??"Sin fecha confirmada"}</dd></div>
      </dl>
      {account.installments?.length ? <ul className={styles.installmentSummary}>{account.installments.map((item, i) =>
        <li key={i}>{item.label} · {formatMoney(item.amountMinor, account.currency)}{item.dueOn ? " · " + item.dueOn : ""}</li>)}</ul> : null}
      {children(account)}
    </article>)}
    {list.total > 20 && <div className={styles.pagination}>
      <button type="button" disabled={!offset} onClick={() => setOffset(n => n - 20)}>Anterior</button>
      <button type="button" disabled={offset + 20 >= list.total} onClick={() => setOffset(n => n + 20)}>Siguiente</button>
    </div>}
  </div>;
}

export function PaymentPlanFields({ account }: { account: WorkspaceAccount }) {
  const initial = account.installments?.length ? account.installments : suggestedInstallments(account.total_minor);
  const [rows, setRows] = useState(() => initial.map((item, id) => ({ ...item, id, amount: moneyInput(item.amountMinor) })));
  const [nextID, setNextID] = useState(initial.length);
  const [percent, setPercent] = useState("50");
  function applyProposal() {
    const n = Number(percent);
    if (!Number.isInteger(n) || n < 1 || n > 100) return;
    const next = suggestedInstallments(account.total_minor, n);
    setRows(next.map((item, i) => ({ ...item, id: nextID + i, amount: moneyInput(item.amountMinor) })));
    setNextID(nextID + next.length);
  }
  return <div className={styles.planFields + " " + styles.full}>
    <p>Las cuotas son previsiones. Confirma las fechas acordadas y registra el dinero solo cuando se reciba.</p>
    <label>Solicitud del comprobante<select name="preference" defaultValue={account.document_preference ?? "unspecified"}>
      <option value="unspecified">Sin indicar</option><option value="requested">Solicitado por el cliente</option><option value="not_requested">El cliente no lo solicitó</option>
    </select><small>Se conserva por separado del seguimiento documental.</small></label>
    <div className={styles.formActions}><label>Adelanto sugerido (%) <input type="number" min={1} max={100} value={percent} onChange={e => setPercent(e.target.value)} /></label>
      <button type="button" onClick={applyProposal}>Usar propuesta</button></div>
    {rows.map((row, i) => <fieldset key={row.id} className={styles.voucherLine}>
      <legend>Cuota {i + 1}</legend>
      <label>Hito <input name="installmentLabel" defaultValue={row.label} required maxLength={60}/></label>
      <label>Importe ({account.currency}) <input name="installmentAmount" inputMode="decimal" required defaultValue={row.amount}/></label>
      <label>Vencimiento acordado <input name="installmentDate" type="date" defaultValue={row.dueOn ?? ""}/></label>
      <button type="button" onClick={() => setRows(rows.filter(x => x.id !== row.id))}>Quitar cuota</button>
    </fieldset>)}
    <button type="button" disabled={rows.length >= 12} onClick={() => {
      setRows([...rows, { id: nextID, label: "Abono adicional", amountMinor: 0, amount: "", dueOn: null }]);
      setNextID(nextID + 1);
    }}>Añadir cuota</button>
  </div>;
}

export function readInstallments(data: FormData, target: number) {
  const amounts = data.getAll("installmentAmount");
  const labels = data.getAll("installmentLabel");
  const dates = data.getAll("installmentDate");
  const items = amounts.map((value, i) => ({ amountMinor: parseMoney(String(value)), label: String(labels[i]).trim(), dueOn: String(dates[i] ?? "") || null }));
  if (items.some(item => !item.amountMinor) || (items.length && items.reduce((sum, item) => sum + item.amountMinor, 0) !== target)) {
    throw new Error("Las cuotas deben ser positivas y sumar el importe contratado.");
  }
  return items;
}

type WorkOverview = {
  reviewCount: number;
  reviews: { id: string; account_id: string|null; occurred_on: string; amount_minor: number; description: string;
    state: "needs_review" | "partially_linked" | "pending_review"; status: string; kind: "receipt"|"refund"|"voucher" }[];
  upcoming: { id: string; title: string; label: string; due_on: string; pending_minor: number }[];
};
const emptyOverview: WorkOverview = { reviewCount: 0, reviews: [], upcoming: [] };

export function FinanceOverview({ currency, revision, onAccount, onVoucher, recent }: {
  currency: Currency; revision: number; onAccount: (id: string) => void; onVoucher:(month:string)=>void; recent: FinanceMovement[];
}) {
  const { list, loading, error } = useRemoteList({ action: "overview", currency }, emptyOverview, revision);
  return <>
    <section className={styles.section}>
      <h2>Seguimiento de comprobantes</h2>
      {error ? <p role="alert">{error}</p> : loading ? <p aria-busy="true">Consultando comprobantes…</p> :
        <><p>{list.reviewCount ? list.reviewCount + " registros por revisar en " + currency + ". Se muestran hasta 12." : "Sin registros con seguimiento pendiente."}</p>
          {list.reviews.map(r => <article className={styles.balanceCard} key={r.kind+":"+r.id}>
            <strong>{({receipt:"Cobro",refund:"Devolución",voucher:"Boleta"})[r.kind]} · {r.description} · {formatMoney(r.amount_minor, currency)}</strong>
            <span>{r.occurred_on} · {DOCUMENT_LABELS[r.state]}{r.status === "voided" ? " · Cobro anulado" : r.status==="external_void"?" · Baja informada":""}</span>
            {r.kind==="voucher"?<button type="button" onClick={()=>onVoucher(r.occurred_on.slice(0,7))}>Ver boletas del mes</button>
              :r.account_id?<button type="button" onClick={()=>onAccount(r.account_id!)}>Ver contrato</button>:null}
          </article>)}</>}
    </section>
    <section className={styles.section}>
      <h2>Próximos cobros</h2>
      {error ? <p>Fechas acordadas no disponibles.</p> : loading ? <p aria-busy="true">Cargando hitos…</p> : list.upcoming.length ?
        <ul>{list.upcoming.map((x, i) => <li key={x.id+":"+i}>{x.due_on} · {x.title} · {x.label} · {formatMoney(x.pending_minor, currency)}</li>)}</ul> :
        <p>Sin cuotas pendientes con vencimiento confirmado.</p>}
    </section>
    <section className={styles.section}>
      <h2>Movimientos recientes del mes</h2>
      {recent.length ? <ul>{recent.slice(0, 5).map(m => <li key={m.id}>{m.occurred_on} · {m.description} · {formatMoney(m.amount_minor,currency)}{m.status === "voided" ? " · Anulado" : ""}</li>)}</ul> :
        <p>Sin movimientos en el mes elegido.</p>}
    </section>
  </>;
}
