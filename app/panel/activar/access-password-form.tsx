"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import styles from "../panel.module.css";
import users from "../usuarios/users.module.css";

export function AccessPasswordForm() {
  const secret = useRef("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const fragment = new URLSearchParams(location.hash.slice(1));
    const token = fragment.get("token_hash");
    if (token) {
      secret.current = token;
      history.replaceState(history.state, "", location.pathname);
    }
    setReady(Boolean(secret.current));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !secret.current) return;
    const input = new FormData(event.currentTarget);
    const password = input.get("password");
    if (password !== input.get("repeat")) { setNotice("Las contraseñas deben coincidir."); return; }
    setBusy(true);
    setNotice("");
    try {
      const res = await fetch("/api/panel/access-password", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: secret.current, password }),
      });
      const data = await res.json();
      if (!res.ok) { setNotice(data.error || "Pide un enlace nuevo al responsable."); return; }
      secret.current = "";
      setDone(true);
    } catch { setNotice("No se confirmó el cambio. Si el enlace se consumió, pide uno nuevo."); }
    finally { setBusy(false); }
  }

  if (done) return <p role="status">Contraseña guardada. Ya puedes ingresar.</p>;
  if (!ready) return <p>Abre el enlace de tu correo o solicita uno nuevo al responsable de Usuarios.</p>;
  return <form className={users.password} onSubmit={submit}>
    <label>Contraseña nueva<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={200} required /></label>
    <label>Confirma la contraseña<input name="repeat" type="password" autoComplete="new-password" minLength={12} maxLength={200} required /></label>
    {notice && <p className={styles.error} role="alert">{notice}</p>}
    <button type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar contraseña"}</button>
  </form>;
}
