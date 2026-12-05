"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ROLE_CODES, ROLE_LABELS, type Capability } from "../../lib/os/capabilities";
import {
  ACCESS_LABELS, ACCESS_MODES, ACCESS_PROFILES, DELEGATED_CAPS, PERMISSION_GROUPS, SCOPED_CAPS,
  STATE_LABELS, USER_STATES, permissionPrerequisites, hasValidAccess,
  type AccessHistory, type DirectoryUser, type UserDirectory, type UserAccessFields,
} from "../../lib/os/user-access";
import styles from "./users.module.css";

const actions = {
  send: "Reenviar invitación", recovery: "Enviar enlace de recuperación", cancel: "Cancelar invitación",
  deactivate: "Desactivar acceso", reactivate: "Reactivar acceso", revoke: "Revocar sesiones",
} as const;
type Action = keyof typeof actions;
const dates = new Intl.DateTimeFormat("es-PE", { dateStyle: "medium", timeStyle: "short", timeZone: "America/Lima" });
const empty: UserAccessFields = {
  name: "", email: "", position: "", phone: "", collaboratorType: "internal", role: "administration",
  mode: "profile", profile: "administrator", capabilities: [...ACCESS_PROFILES[0].caps],
};
const permissionLabel = (capability: string) => PERMISSION_GROUPS.flatMap(group => [...group.options])
  .find(([code]) => code === capability)?.[1] ?? capability;
const eventNames: Record<string, string> = {
  create: "Perfil creado", edit: "Acceso actualizado", send: "Invitación solicitada", recovery: "Recuperación solicitada",
  deactivate: "Acceso desactivado", reactivate: "Acceso reactivado", cancel: "Invitación cancelada", revoke: "Sesiones revocadas",
  email_result: "Resultado de correo", activated: "Cuenta activada", password_reset: "Contraseña actualizada",
  assigned: "Trabajo asignado", unassigned: "Asignación retirada", denied: "Acción bloqueada", confirmation_failed: "Confirmación rechazada",
};

export function UsersDirectory({ owner, capabilities }: { owner: boolean; capabilities: readonly Capability[] }) {
  const [directory, setDirectory] = useState<(UserDirectory & { mailConfigured: boolean }) | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [role, setRole] = useState("");
  const [offset, setOffset] = useState(0);
  const [reload, refresh] = useState(0);
  const [editor, setEditor] = useState<{ user?: DirectoryUser; fields: UserAccessFields; step: number; requestId: string } | null>(null);
  const [confirmation, setConfirmation] = useState<{ user: DirectoryUser; action: Action } | null>(null);
  const [history, setHistory] = useState<{ user: DirectoryUser; rows: AccessHistory[]; more: boolean } | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const available = owner ? capabilities : capabilities.filter(cap => cap !== "users.manage" && cap !== "audit.read");
  const audit = capabilities.includes("audit.read");

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ q: query, role, status, offset: String(offset) });
    fetch("/api/panel/users?" + params, { signal: controller.signal, cache: "no-store" }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "No se pudo leer el directorio.");
      setDirectory(data);
    }).catch((cause: Error) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [query, role, status, offset, reload]);

  const panelOpen = Boolean(editor || confirmation || history);
  useEffect(() => { if (panelOpen) title.current?.focus(); }, [panelOpen, editor?.step]);

  function begin(user?: DirectoryUser) {
    setError(""); setNotice(""); setConfirmation(null); setHistory(null);
    const fields: UserAccessFields = user && user.role !== "owner" ? {
      name: user.name, email: user.email, role: user.role, phone: user.phone, position: user.position,
      collaboratorType: user.collaboratorType, mode: user.mode === "legacy" ? "custom" : user.mode,
      profile: user.profile, capabilities: user.capabilities,
    } : { ...empty, capabilities: empty.capabilities.filter(cap => available.includes(cap)) };
    setEditor({ user, fields, step: 1, requestId: crypto.randomUUID() });
  }
  function close() {
    setEditor(null); setConfirmation(null); setHistory(null); setError("");
    requestAnimationFrame(() => create.current?.focus());
  }
  function update(fields: Partial<UserAccessFields>) {
    setEditor(state => state && ({ ...state, fields: { ...state.fields, ...fields } }));
  }
  function chooseMode(mode: UserAccessFields["mode"]) {
    if (mode === "assigned") {
      update({ mode, profile: "photographer", role: "production", capabilities: SCOPED_CAPS.filter(cap => available.includes(cap)) });
    } else if (mode === "delegate") {
      update({ mode, profile: "administrator", role: "administration", capabilities: [...DELEGATED_CAPS] });
    } else if (mode === "profile") {
      update({ mode, profile: "administrator", role: "administration", capabilities: empty.capabilities.filter(cap => available.includes(cap)) });
    } else {
      update({ mode, profile: null, capabilities: editor?.fields.capabilities.filter(cap => !SCOPED_CAPS.includes(cap)) ?? [] });
    }
  }
  function chooseProfile(key: string) {
    const profile = ACCESS_PROFILES.find(item => item.key === key);
    if (profile) update({ profile: key, role: profile.role, capabilities: profile.caps.filter(cap => available.includes(cap)) });
  }

  function toggle(cap: Capability, checked: boolean) {
    if (!editor) return;
    const next = new Set(editor.fields.capabilities);
    if (checked) {
      function include(item: Capability): boolean {
        if (!available.includes(item) || !permissionPrerequisites(item).every(include)) return false;
        next.add(item);
        return true;
      }
      if (!include(cap)) return;
    } else {
      next.delete(cap);
      let removed = true;
      while (removed) {
        removed = false;
        for (const item of next) if (permissionPrerequisites(item).some(parent => !next.has(parent))) {
          next.delete(item);
          removed = true;
        }
      }
    }
    update({ capabilities: [...next] });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (!editor && !confirmation)) return;
    setError("");
    if (editor && editor.step < 3) {
      if (editor.step === 2 && !hasValidAccess(editor.fields)) { setError("Revisa las dependencias del alcance seleccionado."); return; }
      setEditor({ ...editor, step: editor.step + 1 });
      return;
    }
    const form = new FormData(event.currentTarget);
    const input = { password: form.get("password"), confirmed: form.get("confirmed") === "on" };
    const payload = editor ? {
      ...input, action: editor.user ? "edit" : "create", requestId: editor.requestId, fields: editor.fields,
      id: editor.user?.id, revision: editor.user?.revision,
    } : {
      ...input, action: confirmation!.action, requestId: crypto.randomUUID(), id: confirmation!.user.id, revision: confirmation!.user.revision,
    };
    setBusy(true);
    try {
      const res = await fetch("/api/panel/users", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo guardar.");
      close();
      const mailRequested = !editor ? confirmation?.action === "send" || confirmation?.action === "recovery" : !editor.user;
      setNotice(data.mailState === "sent" ? "El proveedor aceptó el envío del enlace." :
        mailRequested && data.mailState === "failed" ? "La cuenta quedó guardada. El proveedor de correo falló y puedes reintentar desde la ficha." :
        mailRequested && !directory?.mailConfigured ? "Perfil reservado. Configura el canal de correo para enviar la invitación." :
        mailRequested && data.mailState === "uncertain" ? "El estado del envío es incierto. Revisa la ficha antes de reenviar." : "Cambio guardado.");
      refresh(value => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo confirmar el guardado."); }
    finally { setBusy(false); }
  }

  async function showHistory(user: DirectoryUser, before?: string) {
    setEditor(null); setConfirmation(null); setError("");
    if (!before) setHistory({ user, rows: [], more: false });
    setBusy(true);
    try {
      const params = new URLSearchParams({ history: user.id });
      if (before) params.set("before", before);
      const response = await fetch("/api/panel/users?" + params, { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setHistory(old => ({ user, rows: [...(before ? old?.rows ?? [] : []), ...data.history], more: data.history.length === 25 }));
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Historial no disponible."); }
    finally { setBusy(false); }
  }

  const fields = editor?.fields;
  return <div className={styles.page}>
    <header className={styles.hero}>
      <div><h1>Usuarios y accesos</h1><p>Administra quién entra a Crisdal OS y qué puede hacer.</p></div>
      <button ref={create} className={styles.primary} type="button" onClick={() => begin()} disabled={busy}>Crear usuario</button>
    </header>
    {directory && <dl className={styles.stats} aria-label="Resumen de usuarios">
      {([["Total", directory.total], ["Activos", directory.active], ["Invitaciones pendientes", directory.pending], ["Desactivados", directory.disabled]] as const)
        .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>}
    {directory && !directory.mailConfigured && <p className={styles.notice}>El envío de invitaciones requiere configurar el correo de este entorno.</p>}
    {notice && <p className={styles.notice} role="status">{notice}</p>}
    {!panelOpen && error && <p className={styles.error} role="alert">{error} <button type="button" onClick={() => { setError(""); refresh(n => n + 1); }}>Reintentar</button></p>}
    {(editor || confirmation) && <section className={styles.surface} aria-labelledby="access-edit">
      <div className={styles.hero}>
        <h2 id="access-edit" ref={title} tabIndex={-1}>{confirmation ? actions[confirmation.action] : editor?.user ? "Editar usuario" : "Crear usuario"}</h2>
        <button type="button" onClick={close} disabled={busy}>Cerrar</button>
      </div>
      {editor && <ol className={styles.steps}>{["Datos", "Tipo de acceso", "Confirmación"].map((name, index) =>
        <li key={name} aria-current={index + 1 === editor.step ? "step" : undefined}>{index + 1}. {name}</li>)}</ol>}
      <form className={styles.form} onSubmit={submit} autoComplete="off">
        <fieldset disabled={busy} className={styles.group}>
          {editor?.step === 1 && fields && <div className={styles.grid}>
            <label>Nombre completo<input required maxLength={120} minLength={2} value={fields.name} onChange={e => update({ name: e.target.value })} /></label>
            <label>Correo electrónico<input required disabled={Boolean(editor.user)} type="email" maxLength={254} value={fields.email} onChange={e => update({ email: e.target.value.trim() })} /></label>
            <label>Teléfono opcional<input type="tel" maxLength={32} value={fields.phone} onChange={e => update({ phone: e.target.value })} /></label>
            <label>Cargo o puesto<input maxLength={120} value={fields.position} onChange={e => update({ position: e.target.value })} /></label>
            <label>Colaborador<select value={fields.collaboratorType} onChange={e => update({ collaboratorType: e.target.value as UserAccessFields["collaboratorType"] })}><option value="internal">Interno</option><option value="external">Externo</option></select></label>
          </div>}
          {editor?.step === 2 && fields && <>
            <div className={styles.grid}>
              <label>Tipo de acceso<select value={fields.mode} onChange={e => chooseMode(e.target.value as UserAccessFields["mode"])}>
                {ACCESS_MODES.filter(mode => (mode !== "delegate" || owner) && (mode !== "assigned" || available.includes("projects.assigned"))).map(mode =>
                  <option value={mode} key={mode}>{ACCESS_LABELS[mode]}</option>)}
              </select></label>
              {(fields.mode === "profile" || fields.mode === "assigned") && <label>Perfil inicial<select value={fields.profile ?? ""} onChange={e => chooseProfile(e.target.value)}>
                <option value="" disabled>Elige un perfil</option>
                {ACCESS_PROFILES.filter(p => p.caps.some(cap => cap === "projects.assigned") === (fields.mode === "assigned")).map(p =>
                  <option value={p.key} key={p.key}>{p.label}</option>)}
              </select></label>}
              {fields.mode === "custom" && <label>Rol visible<select value={fields.role} onChange={e => update({ role: e.target.value as UserAccessFields["role"] })}>
                {ROLE_CODES.filter(code => code !== "owner").map(code => <option value={code} key={code}>{ROLE_LABELS[code]}</option>)}
              </select></label>}
            </div>
            <p className={styles.muted}>{fields.mode === "assigned" ? "El colaborador verá cada trabajo solo después de asignarlo en Producción."
              : "Marca las acciones autorizadas. Un módulo queda sin acceso cuando no seleccionas ninguna acción."}</p>
            <div className={styles.checks}>{PERMISSION_GROUPS.map(group => {
              const choices = group.options.filter(([cap]) => SCOPED_CAPS.includes(cap) === (fields.mode === "assigned") && available.includes(cap));
              return choices.length ? <section key={group.label}><h3>{group.label}</h3>
                {choices.map(([cap, label]) => <label className={styles.check} key={cap}>
                  <input type="checkbox" checked={fields.capabilities.includes(cap)}
                    disabled={cap === "projects.assigned"} onChange={e => toggle(cap, e.target.checked)} />{label}
                </label>)}
              </section> : null;
            })}</div>
          </>}
          {(editor?.step === 3 || confirmation) && <>
            {fields ? <>
              <p><strong>{fields.name}</strong> · {fields.email} · {ACCESS_LABELS[fields.mode]}</p>
              <h3>Permisos efectivos</h3>
              {fields.capabilities.length ? <ul className={styles.history}>{fields.capabilities.map(cap => <li key={cap}>{permissionLabel(cap)}</li>)}</ul> :
                <p className={styles.muted}>Esta cuenta podrá acceder a su sesión sin permisos de módulos.</p>}
              {fields.mode === "assigned" && <p className={styles.muted}>El acceso se limita a sus asignaciones. Los precios, movimientos y notas administrativas quedan protegidos.</p>}
            </> : <p>Vas a {actions[confirmation!.action].toLowerCase()} de <strong>{confirmation!.user.name}</strong>.</p>}
            <label>Confirma tu contraseña<input name="password" type="password" autoComplete="current-password" required maxLength={200} /></label>
            <label className={styles.check}><input type="checkbox" name="confirmed" required />Confirmo este cambio de acceso</label>
          </>}
        </fieldset>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <div className={styles.actions}>
          {editor && editor.step > 1 && <button type="button" disabled={busy} onClick={() => setEditor({ ...editor, step: editor.step - 1 })}>Atrás</button>}
          <button className={styles.primary} type="submit" disabled={busy}>{busy ? "Guardando…" : editor && editor.step < 3 ? "Continuar" :
            confirmation ? actions[confirmation.action] : editor?.user ? "Guardar acceso" : "Crear cuenta"}</button>
        </div>
      </form>
    </section>}
    {history && <section className={styles.surface} aria-labelledby="access-history">
      <div className={styles.hero}><h2 id="access-history" ref={title} tabIndex={-1}>Historial de {history.user.name}</h2><button type="button" onClick={close} disabled={busy}>Cerrar</button></div>
      {busy && <p role="status">Cargando historial…</p>}{error && <p className={styles.error} role="alert">{error}</p>}
      {!busy && !history.rows.length && !error && <p className={styles.muted}>Aún no hay cambios de acceso registrados.</p>}
      <ol className={styles.history}>{history.rows.map(row => <li key={row.id}>
        <strong>{eventNames[row.action.replace("access.", "")] ?? row.action}</strong> · {dates.format(new Date(row.at))} · {row.by ?? "Sistema"}
        {row.metadata.granted?.length ? <p>Concedidos · {row.metadata.granted.map(permissionLabel).join(", ")}</p> : null}
        {row.metadata.revoked?.length ? <p>Revocados · {row.metadata.revoked.map(permissionLabel).join(", ")}</p> : null}
        {row.metadata.result && <p>{row.metadata.result === "sent" ? "Envío aceptado por el proveedor" : "Envío fallido"}</p>}
      </li>)}</ol>
      {history.more && <button type="button" disabled={busy} onClick={() => void showHistory(history.user, history.rows.at(-1)?.id)}>Cargar anteriores</button>}
    </section>}
    <form className={styles.filters} onSubmit={e => { e.preventDefault(); setOffset(0); setQuery(search.trim()); }}>
      <label>Buscar usuario<input type="search" placeholder="Nombre, correo o cargo" maxLength={100} value={search} onChange={e => setSearch(e.target.value)} /></label>
      <label>Rol<select value={role} onChange={e => { setOffset(0); setRole(e.target.value); }}><option value="">Todos</option>
        {ROLE_CODES.map(code => <option key={code} value={code}>{ROLE_LABELS[code]}</option>)}</select></label>
      <label>Estado<select value={status} onChange={e => { setOffset(0); setStatus(e.target.value); }}><option value="">Todos</option>
        {USER_STATES.map(key => <option key={key} value={key}>{STATE_LABELS[key]}</option>)}</select></label>
      <button type="submit">Buscar</button>
    </form>
    {!directory && !error && <p role="status">Cargando usuarios…</p>}
    {directory && !directory.users.length && <p className={styles.muted}>No hay usuarios que coincidan con estos filtros.</p>}
    {directory && <div className={styles.cards}>
      {directory.users.map(user => <article className={styles.card} key={user.id} aria-label={user.name}>
        <div><span className={styles.tag} data-state={user.state}>{STATE_LABELS[user.state]}</span><h2>{user.name}</h2><p className={styles.muted}>{user.email}</p></div>
        <dl>
          <div><dt>Cargo</dt><dd>{user.position || "Sin cargo indicado"}</dd></div>
          <div><dt>Rol</dt><dd>{ACCESS_PROFILES.find(item => item.key === user.profile)?.label ?? ROLE_LABELS[user.role]}</dd></div>
          <div><dt>Tipo de acceso</dt><dd>{ACCESS_LABELS[user.mode]}</dd></div>
          <div><dt>Último inicio de sesión</dt><dd>{user.lastLogin ? dates.format(new Date(user.lastLogin)) : "Sin registro"}</dd></div>
        </dl>
        {user.state === "pending" && user.mailState === "failed" && <p className={styles.muted}>Último envío fallido.</p>}
        <div className={styles.actions}>
          {user.manageable && <button type="button" onClick={() => begin(user)} disabled={busy}>Editar acceso</button>}
          {audit && (owner || user.manageable) && <button type="button" disabled={busy} onClick={() => void showHistory(user)}>Historial</button>}
        </div>
        {user.manageable && <details><summary>Más acciones{user.sessions ? " · " + user.sessions + (user.sessions === 1 ? " sesión" : " sesiones") : ""}</summary>
          <div className={styles.actions}>
            {(user.state === "active" ? (["recovery", "revoke", "deactivate"] as const) : user.state === "pending" ? (["send", "cancel"] as const) : user.state === "disabled" ? (["reactivate"] as const) : []).map(action =>
              <button key={action} type="button" disabled={busy || (!directory.mailConfigured && (action === "send" || action === "recovery"))} onClick={() => {
                setHistory(null); setEditor(null); setError(""); setNotice(""); setConfirmation({ user, action });
              }}>{actions[action]}</button>)}
          </div>
        </details>}
      </article>)}
    </div>}
    {directory && directory.filtered > 30 && <div className={styles.actions}>
      <button type="button" disabled={offset === 0} onClick={() => setOffset(n => Math.max(0, n - 30))}>Anterior</button>
      <span>{offset + 1}–{Math.min(offset + 30, directory.filtered)} de {directory.filtered}</span>
      <button type="button" disabled={offset + 30 >= directory.filtered} onClick={() => setOffset(n => n + 30)}>Siguiente</button>
    </div>}
  </div>;
}
