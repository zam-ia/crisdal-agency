# Crisdal OS · Finanzas 2.1 Release Candidate

El [PR #33](https://github.com/zam-ia/crisdal-agency/pull/33) se publicó posteriormente con autorización expresa. La ronda actual de aceptación y sus muestras están en [la guía de consolidación](CRISDAL_OS_RELEASE_ACCEPTANCE.md).

Base auditada del [PR #33](https://github.com/zam-ia/crisdal-agency/pull/33): `59bd9c700c07fbd92b39df93cd7101ed4809e3c6`. Cambios de aplicación y base del candidato en [`fa23ac78e22a52c17c58f10780cd17e1245bcbaf`](https://github.com/zam-ia/crisdal-agency/commit/fa23ac78e22a52c17c58f10780cd17e1245bcbaf). La [revisión final y sus controles](https://github.com/zam-ia/crisdal-agency/pull/33/commits) están en el PR. Al aprobar, registrar el SHA exacto aprobado en el ticket de despliegue.

## Cambios del candidato

- La identidad de la compra usa identificación fiscal, tipo, serie y correlativo normalizados. Un documento puede respaldar varios pagos autorizados. El importe documentado se contabiliza una vez y cada pago conserva su propio importe. Las coincidencias históricas ambiguas aparecen como pendientes de revisión.
- Un contrato histórico puede vincularse o reasignarse a un cliente canónico. La operación advierte coincidencias, exige confirmación, verifica el vínculo anterior y audita la decisión. Conserva la cuenta, los movimientos y los comprobantes.
- Las escrituras requieren un contexto seguro, Web Locks y almacenamiento local disponible. Al perder una respuesta, se conserva el marcador para verificar el resultado desde otra pestaña antes de volver a registrar.
- El modo financiero de solo lectura protege la API y las tablas financieras, incluidas las escrituras de versiones anteriores y la aceptación de cotizaciones. Las consultas, exportaciones y operaciones independientes del CRM siguen disponibles.

## Ensayo del propietario

Abrir [Finanzas 2.1 en el equipo Windows de ensayo](http://127.0.0.1:55485/finanzas-rc) con Chrome o Edge. El enlace inicia una sesión sintética de una hora. Funciona en el mismo equipo mientras está activo el proceso local. Los servicios escuchan en loopback y usan una base PostgreSQL y un proveedor de autenticación sintético separados de producción. El despliegue de Vercel del PR solo aporta evidencia de compilación.

- [ ] Aceptar la cotización de ensayo de S/690. Confirmar que se crea una cuenta y que Finanzas muestra el saldo sin registrar un pago.
- [ ] Registrar un adelanto y un saldo. Verificar que el importe sugerido se puede ajustar y que guardar dos veces no crea movimientos adicionales.
- [ ] Registrar un cobro sin boleta y conservar su seguimiento. Importar después una boleta emitida y revisar identificación, fecha, importe y asignación a uno o a varios pagos.
- [ ] Registrar un gasto de proyecto y otro general. Revisar el honorario vinculado a dos pagos y confirmar que el total del documento se muestra una vez.
- [ ] Vincular el contrato histórico de prueba a un cliente existente y revisar advertencia, confirmación y preservación de movimientos.
- [ ] Descargar PEN y USD por separado. La contadora debe comprobar totales, orden de columnas, importes e IGV contra la muestra y aprobar el formato XLSX.

Los datos de ensayo incluyen fotografía S/100, video S/499 y coberturas S/690, S/1,190 y S/1,690. Incluyen adelantos 50/50, pagos completos y adicionales, efectivo, Yape, Plin, transferencia, devoluciones, anulaciones, compras, honorarios y pagos a editores y fotógrafos.

## Controles del candidato

Los scripts de `tests/fixtures/finance-rc/` reproducen la inicialización, la siembra y la medición. Se aplicaron en orden las 19 migraciones desde una base nueva, incluidas las seis de Finanzas 2 y 2.1 y la incremental `20261130162704`. Pasaron las cinco suites SQL de Finanzas y las carreras de idempotencia, compra duplicada y exportación consistente.

Lint, TypeScript, build y 159 pruebas automatizadas aprobadas. En Chrome 158.0.8127.38 y Edge 158.0.4370.45 de Windows se verificaron la aceptación de cotización, el cobro, la importación de PDF/XML, la conciliación, el vínculo al CRM, la compra compartida, la recuperación entre pestañas y el modo de solo lectura. Se probó la interfaz clara y oscura a 320, 390, 768, 1280 y 1440 px mediante emulación de tamaño. Se verificó el aviso y el bloqueo con Web Locks ausente. Un usuario sintético con rol Producción recibió HTTP 403 para una operación financiera.

[GitHub Actions](https://github.com/zam-ia/crisdal-agency/actions/workflows/finance-rc.yml) ejecuta lint, TypeScript, build, pruebas unitarias, migraciones completas, suites SQL y concurrencia contra PostgreSQL 17 sin secretos del repositorio.

Para reproducir el ensayo, usar un checkout sin archivos de entorno y una instancia PostgreSQL 17 de pruebas en `127.0.0.1:55482`. Inicializar `crisdal_finance_rc_qa` y `crisdal_finance_rc_staging` con `bootstrap.sql` y las migraciones en orden. Ejecutar `node tests/fixtures/finance-21/browser.mjs --rc` para QA con Playwright o `node tests/fixtures/finance-21/browser.mjs --serve-rc` para la sesión interactiva. Ambos necesitan `psql` y PostgREST disponibles en el PATH o indicados mediante `FINANCE_PSQL` y `FINANCE_POSTGREST`. Detener el ensayo antes de volver a ejecutar QA en esos puertos.

### Evidencia de ensayo

- [Conciliación en escritorio](evidence/finance-rc/escritorio-conciliacion.png)
- [Conciliación en móvil emulado, tema oscuro](evidence/finance-rc/movil-conciliacion-oscuro.png)
- [Compra compartida entre dos pagos](evidence/finance-rc/compra-compartida.png)
- Para la revisión contable, [XLSX PEN](evidence/finance-rc/ensayo-PEN.xlsx), [XLSX USD](evidence/finance-rc/ensayo-USD.xlsx) y [compras PEN en CSV](evidence/finance-rc/compras-PEN.csv). Se descargaron desde el ensayo autenticado. Los libros contienen siete hojas.
- [XLSX del caso adicional de conciliación](evidence/finance-rc/finanzas-21-ensayo.xlsx)

### Volumen PostgreSQL

Datos sintéticos en una transacción revertida al finalizar. Se probaron 1,800 cuentas, 5,400 movimientos, 1,800 boletas y 600 compras. Cada muestra medida se repitió 20 veces.

| Operación | p50 | p95 |
| --- | ---: | ---: |
| Consultar 20 contratos | 21.88 ms | 108.56 ms |
| Guardar cobro vía RPC | 2.62 ms | 19.87 ms |
| Preparar snapshot PEN para XLSX | 880.44 ms | 1,714.41 ms |

El corte USD se verificó por separado. Los tiempos corresponden a PostgreSQL local con otros procesos de QA activos. Excluyen red, renderizado, generación del archivo XLSX y tiempo humano.

## Despliegue y recuperación

1. Obtener aprobación del propietario y validación del XLSX por la contadora. Identificar el SHA y el proyecto de destino.
2. Comprobar el historial remoto de migraciones y ensayar la restauración de un respaldo recuperable. Registrar totales por moneda, recuentos financieros y resultados de integridad previos.
3. Aplicar en orden únicamente las migraciones pendientes ya ensayadas. Mantener el modo de solo lectura durante la ventana de corte para publicar el frontend compatible y comparar saldos, conciliaciones, permisos y reportes antes de reabrir.
4. Validar la versión desplegada de forma autenticada. Reabrir cuando se confirme la lectura actual y el equipo responsable autorice la escritura.

Como propietario de la base, ejecutar el siguiente cambio para cerrar las escrituras financieras durante un incidente. Las transacciones financieras en curso deben terminar antes de que el cambio quede efectivo.

```sql
begin;
update public.crisdal_finance_runtime set write_enabled = false where singleton;
commit;
```

Se puede volver a un frontend anterior con el esquema incremental y el bloqueo vigente. Esa versión puede mostrar un error genérico si intenta escribir, y sus pantallas o reportes pueden omitir asociaciones y compras compartidas. Para reabrir, desplegar el frontend candidato compatible, cotejar totales con un corte verificado, reconciliar operaciones pendientes con su identificador original y volver a fijar `write_enabled = true` tras autorización. Conservar la tabla de idempotencia y los registros de auditoría. Recuperar desde un respaldo en una instancia separada antes de decidir una restauración y reconciliar los registros posteriores al corte.

## Aprobaciones pendientes

Aceptación operativa por el propietario, revisión contable del XLSX y pruebas en dispositivos Android y iOS físicos. El ensayo local permite al propietario recorrer los casos en el equipo configurado con una base independiente.
