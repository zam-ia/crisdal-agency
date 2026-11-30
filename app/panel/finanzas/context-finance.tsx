"use client";

import Link from "next/link";
import {useState} from "react";
import {financeContextHref,type FinanceContext} from "../../lib/os/finance/workspace";
import {AccountDirectory} from "./workspace-controls";
import styles from "./finance.module.css";

export function ContextFinance({context,canWrite}:{context:FinanceContext;canWrite:boolean}){
  const [open,setOpen]=useState(false);
  return <details className={styles.section} onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>Resumen financiero</summary>
    {open&&<AccountDirectory context={context} revision={0} embedded>{account=>{
      const target={account:account.id};
      return <div className={styles.rowActions}>
        {canWrite&&account.pending_minor>0&&<>
          <Link href={financeContextHref(target,"adelanto")}>Registrar adelanto</Link>
          <Link href={financeContextHref(target,"abono")}>Registrar abono</Link>
          <Link href={financeContextHref(target,"saldo")}>Cobrar saldo</Link>
        </>}
        {canWrite&&<><Link href={financeContextHref(target,"gasto")}>Registrar gasto</Link>
          <Link href={financeContextHref(target,"boleta")}>Importar comprobante</Link></>}
        <Link href={financeContextHref(target)}>Ver en Finanzas</Link>
      </div>;
    }}</AccountDirectory>}
  </details>;
}
