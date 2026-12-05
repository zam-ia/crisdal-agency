"use client";

import { useEffect, useState, type FormEvent } from "react";
import styles from "../usuarios/users.module.css";

type Draft = { id: string; title: string; slug: string; categoryId: string; description: string; serviceType: string; updatedAt: string | null };
type DraftList = { rows: Draft[]; categories: Array<{ id: string; name: string }> };
export function PortfolioDrafts() {
  const [data, setData] = useState<DraftList | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, refresh] = useState(0);
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/panel/portfolio/drafts?offset=" + offset, { signal: controller.signal, cache: "no-store" }).then(async res => {
      const value = await res.json();
      if (!res.ok) throw new Error(value.error);
      setData(value);
    }).catch(cause => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [offset, reload]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy) return;
    const values = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/panel/portfolio/drafts", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...values, id: draft.id, requestId: draft.updatedAt ? crypto.randomUUID() : draft.id, expected: draft.updatedAt }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setNotice("Borrador guardado."); setDraft(null); refresh(n => n + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se confirmó el guardado."); }
    finally { setBusy(false); }
  }

  return <div className={styles.page}>
    <header className={styles.hero}><div><h1>Mis borradores de portafolio</h1><p>Prepara los textos para revisar con el responsable de publicación.</p></div>
      <button className={styles.primary} type="button" disabled={!data || busy} onClick={() => {
        setError(""); setNotice(""); setDraft({ id: crypto.randomUUID(), title: "", slug: "", categoryId: "", description: "", serviceType: "", updatedAt: null });
      }}>Nuevo borrador</button></header>
    {error && <p role="alert" className={styles.error}>{error}</p>}{notice && <p role="status" className={styles.notice}>{notice}</p>}
    {draft && <form key={draft.id} className={styles.surface} onSubmit={submit}>
      <h2>{draft.updatedAt ? "Editar borrador" : "Nuevo borrador"}</h2>
      <fieldset className={styles.group} disabled={busy}>
        <div className={styles.grid}>
          <label>Título<input name="title" required minLength={3} maxLength={180} defaultValue={draft.title}/></label>
          <label>Código breve<input name="slug" required maxLength={120} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" defaultValue={draft.slug}/></label>
          <label>Categoría<select name="categoryId" required defaultValue={draft.categoryId}>
            <option value="">Elige una categoría</option>{data?.categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
          </select></label>
          <label>Servicio<input name="serviceType" required minLength={2} maxLength={180} defaultValue={draft.serviceType}/></label>
        </div>
        <label>Descripción<textarea name="description" required minLength={20} maxLength={4000} rows={4} defaultValue={draft.description}/></label>
        <div className={styles.actions}>
          <button type="submit" className={styles.primary}>{busy ? "Guardando…" : "Guardar borrador"}</button>
          <button type="button" onClick={() => setDraft(null)}>Cancelar</button>
        </div>
      </fieldset>
    </form>}
    {!data && !error && <p role="status">Cargando borradores…</p>}
    {data?.rows.length === 0 && <p className={styles.muted}>Aún no tienes borradores.</p>}
    <div className={styles.cards}>{data?.rows.map(row => <article key={row.id} className={styles.card}>
      <h2>{row.title}</h2><p>{row.description}</p><button type="button" disabled={busy} onClick={() => setDraft(row)}>Editar</button>
    </article>)}</div>
    {(offset > 0 || data?.rows.length === 30) && <div className={styles.actions}>
      <button type="button" disabled={!offset || busy} onClick={() => setOffset(value => Math.max(0, value - 30))}>Anterior</button>
      <button type="button" disabled={data?.rows.length !== 30 || busy} onClick={() => setOffset(value => value + 30)}>Siguiente</button>
    </div>}
  </div>;
}
