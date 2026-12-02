"use client";

import { useRef, useState } from "react";
import type { ImportedVoucher } from "../../lib/os/finance/document-import";
import { formatMoney, parseVoucherNumber } from "../../lib/os/finance/operations";
import { financeWorkspace } from "./workspace-request";
import styles from "./finance.module.css";

type Review = { existing: { issued_on: string; currency: string; receipt_id: string | null } | null };
type Props = {
  currency: "PEN" | "USD";
  paymentMinor?: number;
  expectedCustomer?: string;
  onApply: (value: ImportedVoucher) => void;
};

export function DocumentPreview({ currency, paymentMinor, expectedCustomer, onApply }: Props) {
  const request = useRef(0);
  const [document, setDocument] = useState<ImportedVoucher | null>(null);
  const [readState, setReadState] = useState<"idle" | "reading" | "ready" | "blocked">("idle");
  const [message, setMessage] = useState("");
  const [existing, setExisting] = useState<Review["existing"]>(null);
  const [confirmed, setConfirmed] = useState(false);

  async function choose(file: File) {
    const version = ++request.current;
    setReadState("reading");
    setMessage("");
    setConfirmed(false);
    setExisting(null);
    setDocument(null);
    try {
      const parsed = file.type === "application/pdf"
        ? await (await import("../../lib/os/finance/pdf-browser")).readSunatPdf(file)
        : await (await import("../../lib/os/finance/xml-import")).readSunatXml(file);
      if (version !== request.current) return;
      setDocument(parsed);
      if (parsed.issuerRuc) {
        const id = parsed.number ? parseVoucherNumber(parsed.number) : null;
        const result = await financeWorkspace<Review>({ action: "document", issuerRuc: parsed.issuerRuc, ...id });
        if (version !== request.current) return;
        if (result.existing) {
          setExisting(result.existing);
          setReadState("blocked");
          return;
        }
      }
      setReadState("ready");
    } catch (e) {
      if (version !== request.current) return;
      setReadState("blocked");
      const error = e instanceof Error ? e.message : "";
      setMessage(error.startsWith("Password") || /destroyed|invalid pdf|formaterror|setting up fake worker/i.test(error)
        ? "No se pudo leer este PDF. Revisa si tiene contraseña o usa el registro manual."
        : error || "No se pudo leer. Usa el registro manual.");
    }
  }

  const wrongCurrency = Boolean(document?.currency && document.currency !== currency);
  const comparable = (value: string) => value.normalize("NFD").replace(/\p{Diacritic}/gu,"").trim().replace(/\s+/g," ").toLowerCase();
  const differentRecipient = Boolean(document?.customer && expectedCustomer
    && comparable(document.customer)!==comparable(expectedCustomer));
  const displayedAmount = (amount: number | null) => amount === null ? "Sin dato" : formatMoney(amount, document?.currency ?? currency);
  return <details className={styles.documentImport}>
    <summary>Importar PDF o XML SUNAT</summary>
    <div className={styles.importContent}>
      <p>El archivo se lee en este navegador. Comprueba los datos con el original antes de guardarlos.</p>
      <label>Seleccionar PDF o XML<input type="file" accept="application/pdf,.pdf,application/xml,text/xml,.xml" onChange={e => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) void choose(file);
      }}/></label>
      {readState === "reading" && <p role="status">Leyendo documento…</p>}
      {message && <p role="alert">{message}</p>}
      {existing && <p role="alert">El comprobante ya existe con fecha {existing.issued_on} ({existing.currency}).
        {existing.receipt_id ? " Ya está vinculado a un cobro." : " Abre Comprobantes y usa Corregir datos para vincular un cobro."}</p>}
      {document && <div className={styles.importReview}>
        <h4>Vista previa del {document.source.toUpperCase()}</h4>
        <dl>
          <div><dt>Número</dt><dd>{document.number ?? "Sin dato"}</dd></div>
          <div><dt>Emisión</dt><dd>{document.date ?? "Sin dato"}</dd></div>
          <div><dt>Moneda</dt><dd>{document.currency ?? "Sin dato"}</dd></div>
          <div><dt>Emisor</dt><dd>{document.issuerRuc ?? "Sin dato"}</dd></div>
          <div><dt>Receptor</dt><dd>{document.customer ?? "Sin dato"}{document.documentNumber ? " · " + document.documentType + " " + document.documentNumber : ""}</dd></div>
          <div><dt>Total</dt><dd>{displayedAmount(document.amountMinor)}</dd></div>
          <div><dt>IGV</dt><dd>{displayedAmount(document.igvMinor)}</dd></div>
          <div><dt>Descuento</dt><dd>{displayedAmount(document.discountMinor)}</dd></div>
          {document.taxBases.taxed !== null && <div><dt>Operación gravada</dt><dd>{displayedAmount(document.taxBases.taxed)}</dd></div>}
          {document.taxBases.exempt !== null && <div><dt>Operación exonerada</dt><dd>{displayedAmount(document.taxBases.exempt)}</dd></div>}
          {document.taxBases.unaffected !== null && <div><dt>Operación inafecta</dt><dd>{displayedAmount(document.taxBases.unaffected)}</dd></div>}
        </dl>
        {document.description && <p>{document.description}</p>}
        {document.warnings.map((warning, i) => <p key={i}>{warning}</p>)}
        {wrongCurrency && <p role="alert">La moneda no coincide. Registra el comprobante en la moneda original o envíalo a revisión.</p>}
        {differentRecipient && <p>El receptor difiere del cliente del contrato. Confirma que el comprobante corresponde a este registro. Los datos del cliente se conservan.</p>}
        {paymentMinor !== undefined && document.amountMinor !== null && paymentMinor !== document.amountMinor &&
          <p>El importe del comprobante y el cobro difieren. Se conservan por separado para revisión.</p>}
        {readState === "ready" && !wrongCurrency && <>
          <label className={styles.checkboxLabel}><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} /> Revisé los datos extraídos con el original</label>
          <button type="button" disabled={!confirmed} onClick={() => { onApply(document); setDocument(null); setReadState("idle"); }}>Usar datos revisados</button>
        </>}
      </div>}
    </div>
  </details>;
}
