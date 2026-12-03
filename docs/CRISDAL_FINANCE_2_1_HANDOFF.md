# Crisdal OS · Finanzas 2.1

Auditoría sobre `8d62719b5dd8f79905c37ffe85b9da3253a4c401` en la rama `codex/crisdal-finance-2-operational`. El [PR #33](https://github.com/zam-ia/crisdal-agency/pull/33) conserva los cambios de Finanzas 2 y contiene la revisión 2.1. Las validaciones de datos se ejecutan con PostgreSQL 17 en loopback y sesiones sintéticas. Producción requiere aprobación expresa.

## Recorridos y decisiones

- **Corregir un contrato anterior.** Si hay cuotas activas, el operador confirma su retiro del calendario antes de cambiar el importe. El historial conserva montos, fechas y motivo en auditoría. La preferencia documental se mantiene. El ajuste y el retiro se guardan en la misma transacción.
- **Resolver un cobro incierto.** El navegador conserva solo un identificador opaco por operador, con coordinación entre pestañas. Verificar puede devolver guardado, pendiente o cerrado. Si el intento sigue pendiente, el operador puede cerrarlo expresamente. PostgreSQL usa la misma clave única para el cierre y la escritura. Un guardado en curso mantiene el bloqueo y un intento cerrado no puede completarse después.
- **Detectar cobros repetidos.** Se revisan los cobros vigentes con coincidencia de cuenta, moneda, medio, fecha, importe y referencia bancaria normalizada. Un importe repetido por sí solo no impide registrar el pago. Los cobros antiguos no se modifican automáticamente.
- **Importar y conciliar una boleta.** El PDF digital se reconstruye por posiciones y el texto del servicio termina antes del resumen tributario. Se pueden revisar y guardar IGV, descuento y bases literales, incluido cero. Desde Conciliar se asignan céntimos de uno o varios cobros a una boleta. El saldo, los movimientos de caja y los documentos se consultan por separado.
- **Consultar desde Clientes o Producción.** El resumen desplegable reutiliza el contrato, cobrado neto, saldo, vencimiento confirmado, gastos directos, contribución estimada, flujo y estado documental. Las acciones abren el mismo formulario financiero. Para dar de alta un contrato histórico se selecciona un cliente del CRM. Una coincidencia por servicio o fecha presenta una advertencia.
- **Documentar un gasto.** Registra el pago y abre Comprobante de gasto en Movimientos cuando el proveedor entregue su documento. El comprobante conserva su fecha, importe y estado de revisión de manera independiente. La referencia privada permanece fuera del informe. El formulario conserva un comprobante interno por gasto.
- **Exportar.** Los CSV por tipo se mantienen. El XLSX agrupa ingresos y devoluciones, gastos, ventas, compras, cuentas por cobrar y conciliación en un solo snapshot para la moneda elegida. Por cobrar refleja el momento de consulta. Los identificadores se escriben como texto y los valores de usuario se guardan como celdas de texto, incluso si comienzan con caracteres de fórmula.

## Migraciones incrementales

| Migración | Cambios |
| --- | --- |
| `20261130153113_crisdal_finance_integrity.sql` | Protecciones de contratos y cuotas, detección de referencias repetidas y cierre transaccional de solicitudes. |
| `20261130153622_crisdal_finance_reconciliation.sql` | Asignaciones, validación de saldos disponibles y estado documental común. Los vínculos históricos se conservan hasta conciliarlos expresamente. |
| `20261130153623_crisdal_finance_documents.sql` | Clientes canónicos en contratos históricos, datos de compra y bases de boleta, validación de receptor y datos para panel y CSV. |
| `20261130155308_crisdal_finance_monthly_workbook.sql` | Snapshot del XLSX, con tope explícito de 5000 registros por conjunto. |

Las tablas nuevas tienen RLS y las RPC tienen permisos limitados a `service_role`, con verificación de capacidad del operador dentro de las funciones. La conciliación y el cierre comparten bloqueos con las operaciones que ya existen. [PostgreSQL 17 · Bloqueos](https://www.postgresql.org/docs/17/explicit-locking.html) · [Supabase · Seguridad de vistas](https://supabase.com/docs/guides/database/views#view-security)

## Validación reproducible

- Ejecutar `npm run lint`, `npm test`, `npm run build` y `npx tsc --noEmit --incremental false` desde la raíz con Node 24.
- Crear una base sintética `crisdal_finance_21_final_qa` en `127.0.0.1:55482`. Aplicar las migraciones de la rama en orden sobre una base local con los roles y esquemas base de Supabase. Ejecutar con `psql -X -v ON_ERROR_STOP=1` los archivos `tests/sql/finance-single-entry.sql`, `finance-workspace.sql`, `finance-integrity.sql` y `finance-reconciliation.sql`. Cada archivo revierte sus datos de prueba.
- Ejecutar `node tests/fixtures/finance-21/concurrency.mjs` y `node tests/fixtures/finance-21/browser.mjs` desde el mismo checkout. El browser levanta Next.js y PostgREST en loopback con sesiones de ensayo. `FINANCE_PSQL`, `FINANCE_POSTGREST` y `FINANCE_PLAYWRIGHT` permiten localizar las herramientas. `FINANCE_CHROMIUM` fija el ejecutable de Chromium y `FINANCE_CAPTURE_DIR` el directorio de capturas. Los dos scripts solo usan el nombre de base sintético y los puertos locales fijados. Desechar la base al terminar, ya que estas pruebas conservan datos de ensayo.
- Los PDFs de `tests/fixtures/finance-21/` incluyen texto digital con columnas, IGV ausente, escaneo, cifrado, archivo dañado y cinco páginas. Se regeneran con `node tests/fixtures/finance-21/generate.mjs` y qpdf en el PATH o `FINANCE_QPDF`. El cifrado usa una contraseña de ensayo.

| Caso de la matriz original | Control |
| --- | --- |
| A7 | Plin por el total desde un contrato. Un movimiento y saldo cero. |
| A10 | Dos cobros de 200 y 300 respaldan una boleta de 500. |
| A11 | Dos boletas de 200 y 300 respaldan un cobro de 500. Se rechaza una asignación superior a lo disponible. |
| A14 | Navegador con PDFs sintéticos binarios. Escaneo, contraseña, corrupción, cinco páginas y más de 4 MB sin crear comprobantes. |
| A20 | Devolución y anulación producen alertas en resumen y contrato. El estado oficial de la boleta permanece intacto. |
| A25 | Dos conexiones PostgreSQL comprobaron CSV y XLSX durante una escritura concurrente. El informe ve los registros anteriores juntos y los posteriores juntos. |
| A27 | Arranque sin emisor configurado. El campo requerido queda vacío en registro manual y se puede completar al revisar un original. |
| A29 | Una pestaña verifica mientras otra espera. Se bloquea un segundo guardado, se simula una respuesta perdida y se recupera después del filtro, cierre y recarga. Una transacción pendiente real bloquea el cierre en PostgreSQL. |
| A30 | Reservado para P2. |

Las capturas de escritorio y móvil provienen de Chromium con datos sintéticos. El escenario revisa 320, 390, 768, 1280 y 1440 px en ambos temas. Desde el contrato, el cobro de ensayo usa tres interacciones: cambio de fecha, selección del medio y guardar. En la importación se selecciona el PDF, se confirma la revisión, se aplican los datos y se guarda. La última corrida automatizada midió 0,57 s para guardar el cobro después de llenar el formulario y 1,03 s para leer y aplicar el PDF en loopback. Falta medir los recorridos completos con una persona.

## Despliegue y reversión

1. En un entorno de staging separado, probar con un respaldo recuperable y verificar conteos y saldos antes y después. Aplicar las cuatro migraciones de 2.1 después de las de Finanzas 2, y comprobar las RPC antes de activar el frontend. El preview confirma la compilación y no sustituye las pruebas con una base aislada compatible.
2. Verificar con el propietario un cobro, un documento de compra y una conciliación de ensayo. La contadora debe revisar el significado y orden de columnas del XLSX. Antes de activar producción se requiere aprobación explícita.
3. Ante una reversión, conservar las tablas, asignaciones, cierres y bases ya registrados. Un frontend anterior no muestra asignaciones explícitas. Revisar un modo de solo lectura o corregir el frontend antes de reabrir edición sobre esos documentos. Una reversión de esquema requiere respaldo y una migración inversa revisada. No borrar las filas de cierre para permitir que operaciones viejas vuelvan a ejecutarse.

## Riesgos y alcance pendiente

- Dos dispositivos con perfiles separados pueden guardar pagos del mismo importe si carecen de referencia bancaria. Se trata como pagos distintos cuando no hay evidencia suficiente.
- Las devoluciones históricas pertenecen al contrato y no identifican por sí solas el cobro que debe reasignarse. La bandeja pide revisión en esos casos.
- La cobertura del extractor corresponde al formato de los fixtures. El OCR, recurrencias y bancos siguen en P2. Los originales fiscales permanecen en SUNAT y en el archivo privado de la agencia.
- Quedan por medir los tiempos con el propietario, aprobar columnas con la contadora y ejecutar un ensayo con volumen representativo de staging. La prueba concurrente de exportación ejercita dos conexiones y no constituye una prueba de carga sostenida.
