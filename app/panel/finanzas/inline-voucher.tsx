"use client";

import { useId, useState } from "react";
import type { ImportedVoucher } from "../../lib/os/finance/document-import";
import { limaDate, parseMoney, type FinanceVoucher } from "../../lib/os/finance/operations";
import { inferDocumentType } from "../../lib/os/finance/inline-voucher";
import { DocumentPreview } from "./document-preview";
import { VoucherLineItems } from "./voucher-details";
import styles from "./finance.module.css";

type Props = {
  issuerConfigured: boolean;
  customer: string;
  amount: string;
  description: string;
  date: string;
  currency: "PEN" | "USD";
  busy: boolean;
  inline?: boolean;
  voucher?: FinanceVoucher;
  paymentMinor?: number;
};

function minorInput(value: number | null | undefined) {
  return value === null || value === undefined ? "" : (value / 100).toFixed(2);
}

function knownPaymentAmount(props: Props) {
  if (props.paymentMinor!==undefined) return props.paymentMinor;
  if (!props.inline) return undefined;
  try { return parseMoney(props.amount); } catch { return undefined; }
}

function VoucherFields({ invoice, voucher, issuerConfigured, customer, amount, description, date, currency, busy }: Props & { invoice?: ImportedVoucher }) {
  const [buyer, setBuyer] = useState<string | null>(invoice ? invoice.customer ?? "" : voucher?.customer ?? null);
  const [total, setTotal] = useState<string | null>(invoice ? minorInput(invoice.amountMinor) : voucher ? minorInput(voucher.total_minor) : null);
  const [concept, setConcept] = useState<string | null>(invoice ? invoice.description ?? "" : voucher?.description ?? null);
  const [issued, setIssued] = useState<string | null>(invoice ? invoice.date ?? "" : voucher?.issued_on ?? null);
  const [document, setDocument] = useState(invoice?.documentNumber ?? voucher?.document_number ?? "");
  const [kind, setKind] = useState<string | null>(invoice?.documentType ?? voucher?.document_type ?? null);
  const type = kind ?? inferDocumentType(document);
  const source = invoice?.issuerRuc ? "sunat_" + invoice.source : voucher?.source_kind ?? "sunat_original";
  return <>
    <input type="hidden" name="sourceKind" value={source}/>
    {invoice?.issuerRuc && <input type="hidden" name="importIssuerRuc" value={invoice.issuerRuc}/>}
    {(!issuerConfigured || voucher) && <label>RUC emisor<input required name="inlineIssuer" inputMode="numeric" pattern="[0-9]{11}" maxLength={11} defaultValue={invoice?.issuerRuc ?? voucher?.issuer_ruc ?? ""}/></label>}
    <label>Número de boleta <input required name="inlineNumber" maxLength={20} placeholder="EB01-27" defaultValue={invoice?.number ?? (voucher ? voucher.series + "-" + voucher.number : "")}/></label>
    <label>Fecha real de emisión <input required type="date" name="inlineDate" max={limaDate()} value={issued ?? date} onChange={e => setIssued(e.target.value)}/></label>
    <label>Total de la boleta ({currency}) <input name="inlineAmount" required inputMode="decimal" value={total ?? amount} onChange={e => setTotal(e.target.value)} placeholder="500.00"/></label>
    <label>Concepto de la boleta <input name="inlineDescription" required maxLength={240} value={concept ?? description} onChange={e => setConcept(e.target.value)} placeholder="Servicio de cobertura"/></label>
    <label className={styles.full}>Receptor según el original <input name="inlineCustomer" maxLength={160} value={buyer ?? customer} onChange={e => setBuyer(e.target.value)} placeholder="Nombre o razón social"/><small>Déjalo vacío si el comprobante no consigna un receptor.</small></label>
    <div className={styles.inlineTax + " " + styles.full}>
      <label>Documento del receptor <input name="inlineDocument" inputMode={type === "DNI" || type === "RUC" || !type ? "numeric" : "text"} maxLength={30} value={document} placeholder="DNI o RUC" onChange={e => setDocument(e.target.value)}/></label>
      <label>Tipo de documento <select name="inlineDocumentType" value={type} onChange={e => setKind(e.target.value || null)}>
        <option value="">No consignado / automático</option><option value="DNI">DNI</option><option value="RUC">RUC</option>
        <option value="CE">Carné de extranjería</option><option value="PASSPORT">Pasaporte</option><option value="OTHER">Otro</option>
      </select></label>
    </div>
    <details className={styles.full}>
      <summary>IGV, descuento y bases consignadas</summary>
      <div className={styles.inlineTax}>
        <label>IGV consignado <input name="inlineIgv" inputMode="decimal" placeholder="Sin dato" defaultValue={minorInput(invoice ? invoice.igvMinor : voucher?.igv_minor)}/></label>
        <label>Descuento consignado <input name="inlineDiscount" inputMode="decimal" placeholder="Sin dato" defaultValue={minorInput(invoice ? invoice.discountMinor : voucher?.discount_minor)}/></label>
        <label>Operación gravada <input name="inlineTaxed" inputMode="decimal" placeholder="Sin dato" defaultValue={minorInput(invoice ? invoice.taxBases.taxed : voucher?.taxed_minor)}/></label>
        <label>Operación exonerada <input name="inlineExempt" inputMode="decimal" placeholder="Sin dato" defaultValue={minorInput(invoice ? invoice.taxBases.exempt : voucher?.exempt_minor)}/></label>
        <label>Operación inafecta <input name="inlineUnaffected" inputMode="decimal" placeholder="Sin dato" defaultValue={minorInput(invoice ? invoice.taxBases.unaffected : voucher?.unaffected_minor)}/></label>
      </div>
      <p className={styles.hint}>Cero si el original dice 0.00. Deja el campo vacío si no figura.</p>
    </details>
    <VoucherLineItems disabled={busy} items={invoice?.items ?? voucher?.items}/>
  </>;
}

export function InlineVoucher(props: Props) {
  const title = useId();
  const [applied, setApplied] = useState<ImportedVoucher>();
  const [version, setVersion] = useState(0);
  return <section id={props.inline ? "inline-voucher" : undefined} className={styles.inlineVoucher} aria-labelledby={title}>
    <div className={styles.inlineVoucherHead}>
      <div><h3 id={title}>Boleta emitida en SUNAT</h3><p>Registra los datos del comprobante original.</p></div>
      {props.issuerConfigured && !props.voucher && <small>Emisor Crisdal · RUC configurado</small>}
    </div>
    {!props.voucher && <DocumentPreview currency={props.currency} paymentMinor={knownPaymentAmount(props)} expectedCustomer={props.customer}
      onApply={invoice => { setApplied(invoice); setVersion(n => n + 1); }}/>}
    {applied && <p className={styles.full} role="status">Datos de {applied.source.toUpperCase()} aplicados. Confirma los campos de la boleta antes de guardar.</p>}
    <VoucherFields key={version} {...props} invoice={applied}/>
  </section>;
}
