# Finanzas 2.1 — relevo paralelo RC (no desplegar)
Base: 59bd9c700c07fbd92b39df93cd7101ed4809e3c6. Rama: parallel/finance-rc-hardening. PR #33 no modificado.

## Protección de recuperación entregada en código
- `CRISDAL_FINANCE_READ_ONLY=1` (variable de servidor, no NEXT_PUBLIC) retira finance.write de la sesión efectiva resuelta, conserva finance.read y capacidades ajenas. El panel financiero informa el modo de consulta. La API de Finanzas deniega escrituras, workspace deniega cancelación y la API de Operaciones deniega aceptación de cotizaciones, que crea una cuenta por cobrar. No cambia los roles guardados ni los permisos de PostgreSQL.
- Desactivado si no existe, vacío, 0, false u off; otros valores activan por precaución.
- La medida es una barrera de aplicación, NO un cerrojo global de BD. No protege deployments viejos que no contienen este parche, peticiones ya en vuelo, SQL directo ni credenciales service_role. Un rollback seguro exige detener tráfico de escritura de TODAS las versiones y esperar escrituras en curso, luego servir un frontend compatible en modo consulta. No activar código anterior para editar conciliaciones nuevas. Si se requiere una congelación global, diseñar y ensayar un guard SQL separado.
- No cambiar variable ni activar modo en producción sin autorización. En staging, activar y redeploy; comprobar owner/finance, POST /api/panel/finance, workspace cancel_request, operations quote_accept (403 y cero mutaciones), GET snapshot/export/summary y workspace accounts (lectura disponible). Revisar cotizaciones, clientes, producción y accesos rápidos. Volver a desactivar en staging y repetir una escritura autorizada. Revisar dispositivos con navigator.locks.
- Se agregan pruebas unitarias. No se ejecutaron npm/SQL/E2E en esta sesión: sin acceso de red desde el contenedor para instalar dependencias y sin PostgreSQL local. Las pruebas de integración del flag siguen pendientes.

## Pendientes, orden de ejecución
1. Ejecutar suite completa y comprobar barrera de aplicación en staging. Revisar `AGENTS.md` y documentación local Next.
2. Implementar asociación de contrato existente (no crear cuenta). Revisar candidato SQL en docs/sql. Generar una nueva migración con Supabase CLI, nunca modificar migraciones aplicadas. Probar idempotencia, concurrencia, rol, FK, rechazo de contratos con quote_id y que los importes/relaciones se conservan. Integrar interfaz con motivo y selección canónica, después de prueba SQL.
3. Compras: detectar identidad fiscal normalizada (RUC, tipo, serie y correlativo) entre gastos, incluidos meses distintos. No hacer unique sobre gasto, fecha o importe. Una identidad documental debe tener un importe original único, con asignaciones a uno o más pagos; si faltan identificadores, revisión manual sin asumir deducibilidad. Migrar históricos ambiguos solo tras revisión y no sumar dos veces el documento. Verificar informes y casos concurrentes.
4. Staging aislado: base separada, seis migraciones acumuladas del PR #33, más incrementales verificadas; nunca credenciales reales. Usar casos de 100, 499, 690, 1190 y 1690 soles; 50/50, contado, tres abonos, PEN/USD y devoluciones. Validar totales, saldos, comprobantes y exportaciones. La contadora revisará criterios y columnas de compras/ventas.
5. CI reproducible y revisión humana: lint, TypeScript, npm test, build, cuatro suites SQL, scripts binarios/Chromium/concurrencia existentes; confirmar compatibilidad real Android/iOS, no confundir con responsive.

No fusionar automáticamente ni activar producción. No iniciar P2.

## Segundo bloque de avance
- Validación de revisión de compras compartida cliente/API: exige proveedor, fecha e importe; para factura/boleta/RHE pide identidad fiscal completa. Es un criterio interno; los incompletos pueden guardarse pendientes o por revisar. Cero documentado sigue siendo distinto de ausencia.
- CSV/XLSX marcan identidades repetidas en el conjunto de filas exportado sin alterar importes ni ocultar gastos. Es una alerta, NO deduplicación contable ni control transaccional entre meses. La solución canónica sigue pendiente: una identidad de comprobante y asignaciones a varios pagos, con detección global.
- Candidatos SQL de vinculación histórica y su prueba bajo docs/sql. API y UI conectadas tras un flag de servidor desactivado por defecto: CRISDAL_FINANCE_HISTORICAL_ATTACH=1. No activar hasta generar la migración incremental mediante CLI, aplicar y probar en una base aislada. Requieren ensayo aislado, incluida concurrencia y permisos. Conservan el nombre histórico y las relaciones existentes.

## Evidencia de esta sesión
Se reconstruyeron localmente los dos helpers puros a partir de su contenido remoto; git hash-object coincidió con los blobs `3a6f34d47917408e4ed826f84a26e0deae808f4b` y `12cfaeb6fc6cbc2ad83c3151a40587a5e5dfdbd7`. Node 22.16.0 con --experimental-strip-types ejecutó cinco comprobaciones enfocadas: configuración, reducción de capacidades, cero explícito, documentos incompletos, identidad normalizada. Cinco aprobadas. No equivalen a lint/tsc/npm test/build ni a las pruebas de integración.
