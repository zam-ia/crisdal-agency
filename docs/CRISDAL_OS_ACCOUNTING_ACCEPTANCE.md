# Revisión de la contadora

Estado **PENDIENTE** de aprobación contable. Los comprobantes, identificaciones e importes son sintéticos. Las muestras corresponden a diciembre de 2026.

- [XLSX PEN](evidence/acceptance/ensayo-PEN.xlsx)
- [XLSX USD](evidence/acceptance/ensayo-USD.xlsx)
- [XML sintético de referencia](../tests/fixtures/finance-rc/boleta-ensayo.xml). En la muestra mensual se ajusta su fecha al 1 de diciembre para comparar periodos.

| Hoja | Qué cotejar |
| --- | --- |
| Criterios | Periodo y moneda de cada archivo. |
| Ingresos y devoluciones | Pago Plin de S/100 el 2 de diciembre con referencia `QA-PLIN-TOTAL`, abono de S/249,50, devolución de S/50 y cobro anulado de S/845. El anulado queda identificado y fuera de caja. |
| Gastos | Dos pagos vigentes al editor, S/35 y S/65. |
| Comprobantes de venta | El XML muestra `EB01-0021` y la hoja registra `EB01-21`. El comprobante se emitió el 1 de diciembre. RUC y DNI se exportan como texto. En `EB01-21` el IGV y las bases quedan vacíos. En `EB01-69` el IGV y la base inafecta muestran 0, la base gravada muestra S/690 y la exonerada queda vacía. |
| Comprobantes de compra | El número `000101` conserva sus ceros. Los pagos de S/35 y S/65 comparten un recibo documentado por S/100 una sola vez. |
| Por cobrar actual | Revisar el saldo vigente de cada contrato en la moneda del archivo. |
| Conciliación | Comparar cobros documentados, pendientes y movimientos anulados con las hojas de origen. Revisar PEN y USD por separado. |

## Preguntas

1. ¿Para ventas basta el correlativo canónico `21` contrastado con el XML? ¿Qué control necesita el literal `0021`?
2. ¿La fecha de emisión para comprobantes y la fecha del movimiento para caja cubren el cierre mensual? ¿Cómo prefiere detectar documentos emitidos en un mes y pagados en otro?
3. ¿Es clara la distribución del pago compartido en dos filas con un único importe documental?
4. ¿Los estados y el signo permiten distinguir devoluciones, anulaciones y bajas? ¿Qué conciliación manual requiere cada caso?
5. ¿La distinción entre cero y celda vacía, las bases y los identificadores como texto funciona al importar sus archivos por moneda?
