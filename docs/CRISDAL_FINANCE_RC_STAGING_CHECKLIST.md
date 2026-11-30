# Checklist de staging — Finanzas 2.1 RC
No usar producción, clientes reales ni credenciales reales. Staging debe tener base, proyecto Supabase y variables independientes, sin endpoints públicos de pruebas conectados a producción.

## Contratos sintéticos, todos en PEN
| Servicio | Contratado | Adelanto | Saldo |
|---|---:|---:|---:|
| Foto | 100.00 | 50.00 | 50.00 |
| Video | 499.00 | 249.50 | 249.50 |
| Momento | 690.00 | 345.00 | 345.00 |
| Historia | 1190.00 | 595.00 | 595.00 |
| Cinema | 1690.00 | 845.00 | 845.00 |
| Total | 4169.00 | 2084.50 | 2084.50 |

Registrar adelantos por Yape, Plin, efectivo y transferencia. Importar documentos de ensayo por Foto 50, Video 249.50 y Historia 595; los otros dos casos quedan por revisar (preferencia cliente NO equivale a exención).
Resultado antes de gastos: cobrado 2084.50, documentado 894.50, pendiente 2084.50. Registrar movilidad 25 general y edición 150 directa a Historia: gastos 175, flujo 1909.50. Registrar RHE 150 sin otra salida; flujo no cambia. Historia contribución estimada 1040, flujo asociado 445.
Cobrar saldo Video 249.50: cobrado 2334, pendiente 1835, flujo 2159. No incrementar documentado hasta registrar comprobante. Añadir otro contrato sintético USD 100 y cobro USD 50: PEN intacto.
Conciliación: usar OTRO contrato de 500 con dos pagos de 200 y 300 y una boleta 500 (o dos boletas en otro caso); caja 500, no 1000. Probar rechazo de sobreasignación.
Anular/devolver en caso aislado y comprobar revisión documental, no borrar documento oficial.
Vincular contrato histórico sin client_id (flag habilitado solo tras migración QA): mismo ID, saldo, documentos y gastos, un evento de auditoría; repetir requestId; intentar vincular otro cliente, denegado. Probar cancelación y dos actores.
Compras: dos pagos con misma identidad documental, alertas CSV/XLSX, importes fuente intactos. No sumar documentos repetidos. Queda pendiente control canónico global antes de considerar resuelta la deduplicación.
Modo solo lectura: activar en staging, redeploy; comprobar lectura, exportación, detalle; POST financiero y cancel_request y quote_accept denegados, otros módulos autorizados operativos. Revertir flag en staging y comprobar escritura. La barrera de aplicación no cubre una versión anterior.
 
## Matriz de volumen (metas de ensayo, no datos medidos)
- 250 contratos, 750 movimientos, 500 documentos; luego 1000 contratos y 3000 movimientos.
- Distribuir fechas y monedas, consultas por nombre/periodo y exportación; medir p50/p95 y máximo, registrar máquina, versión y tamaño.
- Comprobar que el límite explícito de 5000 no produce truncamiento silencioso.
- Probar Chromium, Edge, Android Chrome y iOS Safari reales si disponibles; anotar dispositivo, navegador/versión y navigator.locks. No confundir emulación.
- Aceptación humana: contar interacciones y tiempo del cobro/gasto/PDF en teléfono real. No usar tiempos de Playwright como tiempos humanos.
- Revisión contadora: columnas, clasificación de honorarios, criterios de emisión, bases, moneda, fecha del gasto vs emisión, alertas de identidad duplicada.

## Gate
Lint, tsc, npm test, build, suites SQL existentes y nuevas, concurrencia, navegador autenticado, Vercel y staging. Registrar PASS/FAIL/NO EJECUTADO por prueba y versión exacta. Respaldos recuperables, migraciones ordenadas y rollback sin escrituras desde frontend incompatible. No activar producción ni fusionar sin aprobación.
