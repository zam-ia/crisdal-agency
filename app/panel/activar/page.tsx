import Link from "next/link";
import styles from "../panel.module.css";
import { AccessPasswordForm } from "./access-password-form";

export const metadata = { title: "Configurar contraseña | Crisdal OS", referrer: "no-referrer" as const, robots: { index: false, follow: false } };

export default function Page() {
  return <main className={styles.loginPage}>
    <section className={styles.loginCard} aria-labelledby="access-title">
      <h1 id="access-title">Configura tu contraseña</h1>
      <p>Usa el enlace personal recibido por correo. Después podrás ingresar a Crisdal OS.</p>
      <AccessPasswordForm />
      <Link href="/panel/login">Volver al ingreso</Link>
    </section>
  </main>;
}
