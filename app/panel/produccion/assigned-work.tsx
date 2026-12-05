"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ASSIGNMENT_ROLES, type AssignedProject, type ProjectStaff } from "../../lib/os/assigned-work";
import styles from "../usuarios/users.module.css";

const hours = new Intl.DateTimeFormat("es-PE", { hour: "numeric", minute: "2-digit", timeZone: "America/Lima" });
const day = (value: string) => new Intl.DateTimeFormat("es-PE", { dateStyle: "medium", timeZone: "UTC" })
  .format(new Date(value + "T12:00:00Z"));
const stageLabels: Record<string, string> = { planning: "Planificación", coverage: "Cobertura", editing: "Edición",
  review: "Revisión", ready: "Listo", delivered: "Entregado" };
async function fetchWork(url: string, payload?: object, signal?: AbortSignal) {
  const res = await fetch(url, payload ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }
    : { cache: "no-store", signal });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "El trabajo no está disponible.");
  return data;
}

export function MyAssignedWork({ project, agenda = false, canUpdate }: { project?: string; agenda?: boolean; canUpdate: boolean }) {
  const [work, setWork] = useState<AssignedProject[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [offset, setOffset] = useState(0);
  const [busy, setBusy] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const control = new AbortController();
    const query = new URLSearchParams({ view: "mine", offset: String(offset) });
    if (project) query.set("project", project);
    fetchWork("/api/panel/assigned-work?" + query, undefined, control.signal)
      .then(result => { setWork(result.projects); setError(""); })
      .catch(cause => { if (!control.signal.aborted) { setWork(null); setError(cause.message); } });
    return () => control.abort();
  }, [project, offset, revision]);
  async function mark(task: string, done: boolean) {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await fetchWork("/api/panel/assigned-work", { action: "task", task, done, requestId: crypto.randomUUID() });
      setNotice("Tarea actualizada."); refresh(n => n + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se confirmó la actualización."); }
    finally { setBusy(false); }
  }
  return <div className={styles.page}>
    <header className={styles.hero}><div><h1>{agenda ? "Mis eventos" : "Mis proyectos"}</h1>
      <p>{agenda ? "Horario y ubicación de los eventos a tu cargo." : "Consulta tu función, indicaciones y tareas asignadas."}</p></div></header>
    {error && <p className={styles.error} role="alert">{error}</p>}{notice && <p role="status" className={styles.notice}>{notice}</p>}
    {!work && !error && <p role="status">Cargando tus asignaciones…</p>}
    {work?.length === 0 && <p className={styles.muted}>Aún no tienes trabajos en esta página.</p>}
    <section className={styles.cards} aria-label="Trabajos asignados">
      {work?.map(item => <article key={item.id} className={styles.card}>
        <h2>{item.title}</h2><p>{ASSIGNMENT_ROLES[item.role]} · {stageLabels[item.stage] ?? item.stage}</p>
        <dl>
          {item.eventOn && <div><dt>Evento</dt><dd>{day(item.eventOn)}</dd></div>}
          {item.startsAt && item.endsAt && <div><dt>Horario de Lima</dt><dd>{hours.format(new Date(item.startsAt))}–{hours.format(new Date(item.endsAt))}</dd></div>}
          {item.location && <div><dt>Ubicación</dt><dd>{item.location}</dd></div>}
          {!agenda && item.dueOn && <div><dt>Límite</dt><dd>{day(item.dueOn)}</dd></div>}
        </dl>
        {item.instructions && <div><h3>Indicaciones</h3><p>{item.instructions}</p></div>}
        {!agenda && item.tasks.length > 0 && <div><h3>Mis tareas</h3>{item.tasks.map(task => <label key={task.id} className={styles.check}>
          <input type="checkbox" checked={task.done} disabled={busy || !canUpdate || item.stage === "delivered"} onChange={e => void mark(task.id, e.target.checked)} />
          {task.title}{task.dueOn ? " · " + day(task.dueOn) : ""}
        </label>)}</div>}
      </article>)}
    </section>
    {(offset > 0 || work?.length === 30) && <div className={styles.actions}>
      <button type="button" disabled={busy || !offset} onClick={() => setOffset(n => Math.max(0, n - 30))}>Anterior</button>
      <button type="button" disabled={busy || work?.length !== 30} onClick={() => setOffset(n => n + 30)}>Siguiente</button>
    </div>}
  </div>;
}

export function AssignmentEditor({ project }: { project: string }) {
  const [data, setData] = useState<ProjectStaff | null>(null);
  const [userId, setUser] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reload, refresh] = useState(0);
  const selected = data?.assignments.find(entry => entry.userId === userId);
  useEffect(() => {
    const control = new AbortController();
    fetchWork("/api/panel/assigned-work?" + new URLSearchParams({ view: "staff", project }), undefined, control.signal)
      .then(result => setData(result)).catch(cause => { if (!control.signal.aborted) setError(cause.message); });
    return () => control.abort();
  }, [project, reload]);

  async function command(payload: object, success: string, url = "/api/panel/assigned-work") {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await fetchWork(url, { ...payload, requestId: crypto.randomUUID() });
      setNotice(success); refresh(n => n + 1); return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se confirmó el cambio."); }
    finally { setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    void command({ action: "assign", project, userId, revision: selected?.revision ?? 0,
      role: fields.get("role"), activityId: fields.get("activityId") || null,
      location: fields.get("location"), instructions: fields.get("instructions") }, "Asignación guardada.");
  }

  return <section className={styles.surface} aria-labelledby="assign-team-title">
    <h2 id="assign-team-title">Equipo asignado</h2>
    <p className={styles.muted}>Comparte solo lo necesario para ejecutar este trabajo. Escribe indicaciones operativas sin importes ni datos privados.</p>
    {error && <p role="alert" className={styles.error}>{error}</p>}{notice && <p role="status" className={styles.notice}>{notice}</p>}
    {!data && !error && <p role="status">Cargando equipo…</p>}
    {data && <>
      {data.assignments.length ? <ul className={styles.history}>{data.assignments.map(item => <li key={item.userId}>
        {item.name} · {ASSIGNMENT_ROLES[item.role]}{item.active ? "" : " · Acceso desactivado"}{" "}
        <button type="button" disabled={busy} onClick={() => setUser(item.userId)}>Editar asignación</button>
      </li>)}</ul> : <p>Aún no hay colaboradores asignados.</p>}
      <label>Colaborador<select value={userId} disabled={busy} onChange={e => setUser(e.target.value)}>
        <option value="">Elige un colaborador</option>{data.people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
        {selected && !data.people.some(person => person.id === selected.userId) ? <option value={selected.userId}>{selected.name}</option> : null}
      </select></label>
      {userId && <form className={styles.form} key={userId + ":" + (selected?.revision ?? 0)} onSubmit={save}>
        <fieldset className={styles.group} disabled={busy}>
          <div className={styles.grid}>
            <label>Función<select name="role" defaultValue={selected?.role ?? "lead_photo"}>
              {Object.entries(ASSIGNMENT_ROLES).map(([code, title]) => <option key={code} value={code}>{title}</option>)}
            </select></label>
            <label>Horario de agenda<select name="activityId" defaultValue={selected?.activityId ?? ""}>
              <option value="">Sin horario vinculado</option>{data.activities.map(item =>
                <option key={item.id} value={item.id}>{item.title} · {hours.format(new Date(item.startsAt))}</option>)}
            </select></label>
          </div>
          <label>Ubicación operativa<input name="location" maxLength={240} defaultValue={selected?.location ?? ""} /></label>
          <label>Indicaciones<textarea name="instructions" maxLength={1600} rows={3} defaultValue={selected?.instructions ?? ""} /></label>
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={selected?.active === false}>Guardar asignación</button>
            {selected && <button type="button" onClick={() => {
              if (window.confirm("¿Retirar esta asignación y su acceso al proyecto?")) void command({
                action: "remove", project, userId, revision: selected.revision,
              }, "Asignación retirada.").then(ok => { if (ok) setUser(""); });
            }}>Retirar asignación</button>}
          </div>
        </fieldset>
      </form>}
      {selected?.active && <form className={styles.form} onSubmit={async e => {
        e.preventDefault();
        const form = e.currentTarget;
        const fields = new FormData(form);
        if (await command({ action: "task", projectId: project, assignedTo: userId, title: fields.get("task"), dueOn: fields.get("dueOn") || null },
          "Tarea creada para este colaborador.", "/api/panel/operations")) form.reset();
      }}>
        <h3>Tarea para {selected.name}</h3><div className={styles.grid}>
          <label>Tarea<input name="task" required minLength={2} maxLength={180} /></label>
          <label>Fecha límite<input name="dueOn" type="date" /></label>
        </div><button type="submit" disabled={busy}>Añadir tarea asignada</button>
      </form>}
    </>}
  </section>;
}
