# Crisdal OS · Consolidación y aceptación

La versión financiera activa proviene del [PR #33](https://github.com/zam-ia/crisdal-agency/pull/33), integrado en `0076d45e6e0bcd6c279c5f0a3c594031875db0c0`. Su árbol coincide con `662e079c07f120a6d890e3d4f9ad659729f2682d`. El [PR #34](https://github.com/zam-ia/crisdal-agency/pull/34), en borrador, reúne el candidato público [`6c763e1d995f48a7f107c71c31f0cfe8c0499eae`](https://github.com/zam-ia/crisdal-agency/commit/6c763e1d995f48a7f107c71c31f0cfe8c0499eae). Se incorporó la base actual a ese candidato sin fusionarlo a producción. La rama financiera preliminar se revisó por separado y continúa como referencia.

Esta ronda ejecuta QA en bases y usuarios ficticios, con servicios en loopback. El PR de aceptación reúne pruebas y evidencia. La lógica financiera desplegada conserva el código de `0076d45`.

## Validación técnica y evidencia

| Control | Resultado |
| --- | --- |
| Finanzas · dependencias, lint, TypeScript, pruebas y build | Instalación limpia con `npm ci`. Suite local de 159 casos sin fallos. El PR de aceptación ejecuta los controles sobre su propia revisión. |
| Finanzas · PostgreSQL 17 | 19 migraciones desde base nueva, cinco suites SQL y concurrencia aprobadas. Verifica los permisos, conserva idempotencia y bloquea los escritores antiguos durante solo lectura. |
| Finanzas · navegador Windows | Chrome 158.0.8127.107 y Edge 158.0.4370.45 completaron el recorrido. La cuenta nace con S/750 y cero cobros. Se registran S/375 por Yape y S/375 en efectivo, el proyecto conserva el cliente y los movimientos totalizan S/750. Se comprobaron gasto, comprobante compartido, importación de PDF/XML y exportación. |
| Finanzas · responsive | 320, 375, 390, 430, 768, 1024, 1280, 1440 y 1920 px en claro y oscuro, sin overflow horizontal en el formulario de conciliación. Se verificó el bloqueo simulado sin Web Locks. |
| Contabilidad | Nuevos XLSX PEN y USD de siete hojas para diciembre de 2026. Se verificaron S/249,50, identificadores textuales, dos pagos de honorarios por S/100 y un único importe documental. La prueba de concurrencia valida el snapshot del reporte. |
| Público | Chrome para Windows completó 11 rutas con Next.js y PostgREST aislados. Se verificó promoción histórica, borrador 404, aviso en flujo, 9 anchos y ambos caminos a WhatsApp con interceptación. Suite local de 165 casos sin fallos. |
| Fallos recuperados | El arranque inicial necesitó más de 15 s de compilación. El registro de navegación del arnés llegó a contar más de una solicitud del mismo destino. Se repitieron los recorridos con espera de arranque y verificación de las URL exactas. |
| No ejecutado | Safari de iOS y Chrome de Android físicos, teclado y zoom nativos, sesión real del propietario y medición con proveedores externos habilitados. |

Archivos de QA ampliados: `tests/fixtures/finance-21/browser.mjs`, `tests/sql/finance-release-candidate.sql` y `tests/fixtures/finance-rc/acceptance-workbooks.ts`. El PR #34 incorpora `tests/fixtures/public-acceptance.mjs` y actualiza su [registro de QA](https://github.com/zam-ia/crisdal-agency/blob/6c763e1d995f48a7f107c71c31f0cfe8c0499eae/docs/CRISDAL_PUBLIC_QA.md).

- Finanzas: [escritorio](evidence/acceptance/escritorio-conciliacion.png), [móvil emulado](evidence/acceptance/movil-conciliacion-oscuro.png), [cobro](evidence/acceptance/registro-cobro.png), [importación](evidence/acceptance/importacion-boleta.png), [compra compartida](evidence/acceptance/compra-compartida.png), [ficha de cliente](evidence/acceptance/ficha-financiera-cliente.png).
- Contabilidad: [XLSX PEN](evidence/acceptance/ensayo-PEN.xlsx), [XLSX USD](evidence/acceptance/ensayo-USD.xlsx) y [compras PEN en CSV](evidence/acceptance/compras-PEN.csv).
- Web pública: [capturas del destacado, caso y consulta](https://github.com/zam-ia/crisdal-agency/tree/6c763e1d995f48a7f107c71c31f0cfe8c0499eae/docs/evidence/public-acceptance).

## Revisión de módulos

| Área | Evidencia y alcance |
| --- | --- |
| Clientes | La identidad operativa usa el teléfono validado y único. Los contratos históricos se vinculan después de confirmación y mantienen el historial. |
| Cotizaciones | La aceptación requiere permisos de cotización y escritura financiera. El vínculo único crea una cuenta y un proyecto. Un cobro requiere su propio registro. |
| Agenda y disponibilidad | La proyección cubre las fechas bloqueadas en horario de Lima y entrega solo día y estado. Una fecha sin verificación se ofrece para consulta. |
| Producción | El proyecto conserva la cotización y el cliente. La ficha consume el resumen financiero existente y precarga el contrato en el formulario de gasto. |
| Finanzas | La caja usa movimientos registrados. La conciliación y los comprobantes se muestran como documentación y conservan sus propios estados. |
| Portafolio | El repositorio filtra por publicación, categoría visible y consentimiento. El caso destacado reutiliza medios, galería y ficha existentes. |
| Paquetes y promociones | Los planes y precios existentes se conservan. Los destinos públicos se comprueban aparte de las referencias de cobro. |
| Entregas | La ruta pública exige habilitación explícita y un enlace válido. Las pruebas existentes verifican expiración y denegación por defecto. |
| Administración | Las rutas exigen capacidades y la API repite la autorización. Producción recibe HTTP 403 si intenta operar Finanzas. |
| Web pública | La revisión usa el Next.js real con PostgREST y fichas sintéticas. Los clics a WhatsApp se interceptan dentro del navegador de ensayo. |

## Criterio contable

- Los ingresos, devoluciones y gastos se seleccionan por fecha del movimiento. Los anulados aparecen identificados y quedan fuera de los totales de caja.
- Las ventas se seleccionan por fecha de emisión. Las compras con fecha documental se seleccionan por esa fecha. Si falta, se usa la fecha del gasto. Un comprobante compartido aparece asociado a cada pago y su importe documental se contabiliza una vez. Si se anula el pago que originó la asociación, la compra permanece documentada y el pago se excluye de caja.
- El informe separa PEN de USD. «Por cobrar actual» usa el saldo al momento de la exportación. El XLSX se arma desde un mismo snapshot. El límite de 5.000 filas por hoja produce un aviso explícito en vez de truncar.
- La identificación fiscal y los correlativos de compra se escriben como texto. En ventas, la clave fiscal actual normaliza el correlativo antes de guardar. Por ello, el informe de venta muestra el valor canónico. La contadora debe confirmar si necesita una columna con el literal del original.
- Los archivos sirven para conciliación interna. La emisión y las bajas oficiales se gestionan en SUNAT. La preferencia del cliente respecto a la boleta se registra aparte.

## Aceptación del propietario y de la contadora

1. Abrir el [ensayo local de Finanzas](http://127.0.0.1:55485/finanzas-rc) desde el equipo configurado con Chrome o Edge.
2. Aceptar la cotización sintética S/690 y comprobar que el saldo nace sin abono. Registrar el adelanto, verificar el proyecto, agregar un gasto y pagar el saldo. Comparar los resúmenes.
3. Registrar un pago y adjuntar una boleta emitida usando los fixtures. Repetir con PDF, XML y captura manual. Comparar campos vacíos con importes de cero.
4. Revisar dos pagos de edición de S/35 y S/65. Comprobar que el respaldo de S/100 aparece una vez y comparar los importes de caja y documentación.
5. Descargar el XLSX con las dos monedas por separado. La contadora debe cotejar las siete hojas, las fechas, los céntimos, las bajas y el periodo documental. Registrar la aprobación del formato cuando complete la revisión.
6. En Chrome Android y Safari iOS, entrar a un ensayo HTTPS autorizado. Probar selección de fecha, teclado virtual, formularios a pantalla estrecha, modo oscuro, selección local de PDF/XML, dos pestañas y recuperación tras una respuesta incierta. Confirmar que el navegador permite Web Locks y almacenamiento. Si falta una capacidad, comprobar que el aviso conserva la lectura y bloquea la escritura. Este ensayo permanece en loopback de Windows.
7. Abrir el PR público y recorrer portada, ficha y consulta. Confirmar el texto del mensaje antes de abrir WhatsApp. Para publicar el caso, validar originales, portada y permiso web mediante el editor existente.

Las metas de tiempo humano quedan pendientes de medición por el equipo. Los tiempos del navegador automatizado sirven para diagnóstico técnico.

## Recuperación y despliegue

1. Registrar SHA y destino aprobados e inventariar las migraciones. Antes de un cambio de base, crear respaldo de la información afectada y ensayar su recuperación en aislamiento. Comparar recuentos, importes por moneda y claves de los registros.
2. En una ventana autorizada, aplicar solo los ficheros pendientes en el orden del repositorio. Validar las relaciones, totales, conciliaciones y permisos antes de activar una nueva versión.
3. Para un incidente financiero, un operador autorizado puede fijar `crisdal_finance_runtime.write_enabled = false`. Las lecturas permitidas y el CRM independiente siguen disponibles. Conservar los identificadores de idempotencia y verificar las solicitudes inciertas antes de reintentar.
4. Si se revierte el frontend, mantener el bloqueo durante la comparación. Algunas vistas anteriores omiten la reconciliación o los comprobantes compartidos. Reabrir las escrituras tras comprobar la versión compatible y volver a comparar el saldo.
5. Reconciliar cualquier dato posterior al corte antes de restaurar una copia. Mantener el PR público en borrador hasta que se apruebe su despliegue.

Véase la [guía financiera](CRISDAL_FINANCE_RELEASE_CANDIDATE.md) para el SQL de suspensión y el procedimiento de vuelta atrás.

## Pendientes priorizados

| Prioridad | Evidencia e impacto | Siguiente acción |
| --- | --- | --- |
| P1 | Chrome y Safari físicos necesitan verificar selector nativo de archivos, teclado y dos pestañas. | Ejecutar el checklist en los teléfonos del equipo bajo un origen de ensayo autorizado. |
| P1 | El formato contable y el tratamiento del correlativo canónico requieren validación de la contadora. | Revisar las muestras antes de solicitar cambios de esquema o de formato. |
| P1 | El destacado corporativo solo tiene un fixture de QA. | Proporcionar originales y verificar el permiso específico para web en el editor. |
| P2 | La disponibilidad pública bloquea por proyección de agenda. La capacidad simultánea por equipo requiere una decisión operativa. | Mantener «Consultar» cuando el equipo no haya verificado fecha y capacidad. |
