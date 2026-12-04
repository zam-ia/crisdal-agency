# Crisdal OS · Consolidación y aceptación

La versión financiera activa proviene del [PR #33](https://github.com/zam-ia/crisdal-agency/pull/33), integrado en `0076d45e6e0bcd6c279c5f0a3c594031875db0c0`. Su árbol coincide con `662e079c07f120a6d890e3d4f9ad659729f2682d`. El [PR #34](https://github.com/zam-ia/crisdal-agency/pull/34) sigue en borrador en `81f125da9d087cfe8edd00cae08a05bd289faaea`, con la base actual integrada en su rama. El [PR #36](https://github.com/zam-ia/crisdal-agency/pull/36) reúne esta aceptación. El PR #35 de Dependabot sigue separado.

## P0 · Producción verificada el 4 de diciembre de 2026

| Control | Estado y resultado |
| --- | --- |
| GitHub y Vercel | **VERIFICADO**. `main` y el despliegue activo coinciden en `0076d45e6e0bcd6c279c5f0a3c594031875db0c0`. Proyecto `zam-ias-projects/crisdal-agency`, entorno Production y estado Ready. [Despliegue](https://vercel.com/zam-ias-projects/crisdal-agency/HNSQuiTrdYW3WaCu1z1xKMyvD7RL) · [Sitio](https://crisdal-agency.vercel.app/) |
| Supabase e historial | **VERIFICADO**. Proyecto CRISDAL LANDING, referencia `emdheaugznkzskrgkyaw`, PostgreSQL 17.6 y estado saludable. Las 19 migraciones coinciden con `main`, incluidas las siete de Finanzas 2.1. Pendientes **0**. |
| Compatibilidad | **VERIFICADO**. 9 relaciones requeridas y 21 RPC presentes. Lectura de las proyecciones y del libro mensual disponible en PEN y USD. El panel deriva al ingreso y las API y exportaciones devuelven 401 sin sesión. Queda pendiente la validación operativa con la cuenta del propietario. |
| Permisos e integridad | **VERIFICADO**. Las 21 RPC operativas están disponibles para `service_role` y restringidas frente a `anon` y `authenticated`. Ocho tablas con RLS y siete guardas activas. Existe `crisdal_finance_runtime` con `write_enabled = true`. Los controles de asignaciones por moneda, anulaciones y sobreasignación de cobros y comprobantes devolvieron cero incidencias. |
| Errores recientes | **VERIFICADO** dentro de las ventanas consultadas. Vercel mostró 0 errores y 0 fatales en 30 minutos (aprox. 05:28–05:58 Lima). El filtro de Finanzas en Supabase devolvió 0 coincidencias en 24 h. La muestra de Vercel incluye lecturas y tiene cobertura limitada de uso real. |
| Respaldo | **VERIFICADO** para el corte financiero cifrado del 2 de diciembre. Se contrastó la huella SHA-256, se descifró en memoria y se restauraron cinco conjuntos de datos con comparación de huella del libro y claves foráneas. **PENDIENTE** de verificar un respaldo integral administrado o PITR. El corte cubre su alcance financiero hasta la fecha de captura. |

La auditoría productiva se limitó a lecturas. El riesgo de recuperación es el intervalo posterior al corte del respaldo. Antes de una futura restauración, conciliar ese intervalo y obtener un respaldo vigente del alcance afectado. Si aparece una incompatibilidad entre aplicación y esquema, aplicar el procedimiento de contención y recuperación de esta guía con autorización.

El QA operativo posterior usa bases y usuarios ficticios, con servicios en loopback.

## Validación técnica y evidencia

| Control | Resultado |
| --- | --- |
| Finanzas · dependencias, lint, TypeScript, pruebas y build | Instalación limpia con `npm ci`. Suite local de 159 casos sin fallos. El PR de aceptación ejecuta los controles sobre su propia revisión. |
| Finanzas · PostgreSQL 17 | 19 migraciones desde base nueva, cinco suites SQL y concurrencia aprobadas. Verifica los permisos, conserva idempotencia y bloquea los escritores antiguos durante solo lectura. |
| Finanzas · navegador Windows | Chrome 158.0.8127.107 y Edge 158.0.4370.45 completaron el recorrido. La cuenta nace con S/750 y cero cobros. Se registran S/375 por Yape y S/375 en efectivo, el proyecto conserva el cliente y los movimientos totalizan S/750. Se comprobaron gasto, comprobante compartido, importación de PDF/XML y exportación. |
| Finanzas · responsive | 320, 375, 390, 430, 768, 1024, 1280, 1440 y 1920 px en claro y oscuro, sin overflow horizontal en el formulario de conciliación. Se verificó el bloqueo simulado sin Web Locks. |
| Contabilidad | XLSX PEN y USD de siete hojas generados en una base PostgreSQL separada. Se comprobaron fechas de pago y emisión distintas, correlativos, identificadores como texto, IGV cero frente a vacío, bases, pagos compartidos, devolución y anulación. [Checklist contable](CRISDAL_OS_ACCOUNTING_ACCEPTANCE.md) |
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

## P1 · Aceptación operativa

| Revisión | Estado |
| --- | --- |
| [Ensayo del propietario](http://127.0.0.1:55485/finanzas-rc) · [Guía breve de los cuatro escenarios](CRISDAL_OS_OWNER_ACCEPTANCE.md) | **VERIFICADO** el acceso al ensayo y la recuperación técnica tras un 503 posterior al commit. Se comprobó desde otra pestaña que existía un solo movimiento por la referencia. La revisión humana está **PENDIENTE**. Registrar **APROBADO POR EL PROPIETARIO** únicamente tras confirmación explícita. |
| [XLSX y preguntas para la contadora](CRISDAL_OS_ACCOUNTING_ACCEPTANCE.md) | **VERIFICADO** técnicamente. Aprobación contable **PENDIENTE**. |
| [Android e iPhone](CRISDAL_OS_MOBILE_ACCEPTANCE.md) | **NO EJECUTADO** en teléfonos. El origen HTTPS privado y los dispositivos están **PENDIENTES**. |
| [PR #34](https://github.com/zam-ia/crisdal-agency/pull/34) | **VERIFICADO** en borrador y con vista previa Ready. **BLOQUEADO** para fusión hasta autorización. La publicación del caso requiere originales y permiso web. |

Las metas de tiempo humano quedan pendientes de medición por el equipo. Los tiempos del navegador automatizado sirven para diagnóstico técnico.

### Publicación independiente del PR #34

La portada sin un caso elegible se probó con Chrome en 390 y 1440 px, Next.js y PostgreSQL de QA. Conservó encabezado, coberturas, consulta de fecha y aviso de medición en el flujo. Dos casos sintéticos en borrador devolvieron 404. Se interceptó el destino principal `+51 987 088 359` con fecha en el mensaje y se comprobó el secundario `+51 992 566 725` en Contacto.

1. Verificar el HEAD y la [vista previa](https://vercel.com/zam-ias-projects/crisdal-agency/APCaRTMxhCSfYkvs7bdoo7RVbtSa) del PR #34. Conservar la ficha corporativa en borrador.
2. Pedir la autorización explícita del propietario para fusionar las mejoras de WhatsApp y usabilidad. Con esa autorización, verificar los checks del SHA exacto y fusionar el PR a `main` en su propio release.
3. Después del despliegue automático, comprobar que el alias de producción apunta al SHA aprobado. Verificar portada, contacto, consulta y aviso de medición. Comprobar los destinos de WhatsApp por sus enlaces.
4. Si hay una regresión, registrar SHA y síntoma. El último despliegue compatible es el punto de recuperación autorizado. El caso corporativo seguirá en borrador hasta una aprobación independiente con originales y permiso web.

## Recuperación y despliegue

1. Registrar SHA y destino aprobados e inventariar las migraciones. Antes de un cambio de base, crear respaldo de la información afectada y ensayar su recuperación en aislamiento. Comparar recuentos, importes por moneda y claves de los registros.
2. En una ventana autorizada, aplicar solo los ficheros pendientes en el orden del repositorio. Validar las relaciones, totales, conciliaciones y permisos antes de activar una nueva versión.
3. Para un incidente financiero, un operador autorizado puede fijar `crisdal_finance_runtime.write_enabled = false`. Las lecturas permitidas y el CRM independiente siguen disponibles. Conservar los identificadores de idempotencia y verificar las solicitudes inciertas antes de reintentar.
4. Si se revierte el frontend, mantener el bloqueo durante la comparación. Algunas vistas anteriores omiten la reconciliación o los comprobantes compartidos. Reabrir las escrituras tras comprobar la versión compatible y volver a comparar el saldo.
5. Reconciliar cualquier dato posterior al corte antes de restaurar una copia. Mantener el PR público en borrador hasta que se apruebe su despliegue.

Véase la [guía financiera](CRISDAL_FINANCE_RELEASE_CANDIDATE.md) para el SQL de suspensión y el procedimiento de vuelta atrás.

## P2 · Backlog

[Oportunidades priorizadas](CRISDAL_OS_POST_RELEASE_BACKLOG.md) en Comercial, Producción, Finanzas y UX, con problema, impacto, esfuerzo, dependencias y riesgo. Estado **PENDIENTE** de priorización con el propietario.
