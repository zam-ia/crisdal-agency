# Crisdal OS · Finanzas 2

Base revisada: `1bc39125cb4b6fa85794a6408f64945f5b7ccda7`. Desarrollo en `codex/crisdal-finance-2-operational`. El trabajo paralelo de simulación se mantuvo separado. La validación usa datos sintéticos y PostgreSQL 17 aislado. No se actualizó producción.

## Recorridos

1. **Contrato.** Desde Clientes o Producción, abre Finanzas con el contexto seleccionado. En Por cobrar puedes encontrar también contratos históricos por cliente, servicio o fecha. Guarda un plan de cuotas solo si el acuerdo lo requiere. Puedes usar la división sugerida, ajustarla o registrar un pago completo. Solo se muestran vencimientos que se hayan consignado.
2. **Cobro.** Usa Registrar adelanto, Registrar abono o Cobrar saldo. Verifica el importe, selecciona el medio y confirma la fecha real. La referencia bancaria se conserva por separado. Efectivo genera una referencia interna estable si se deja vacía. El comprobante se puede registrar junto con el cobro o después.
3. **Comprobante.** Selecciona el PDF con texto o XML UBL original. Revisa la vista previa, confirma los campos y guarda. El archivo se lee en el navegador. Datos esenciales ilegibles se rellenan manualmente desde el original. Si existe una coincidencia fiscal, se muestra el estado del registro y se puede vincular desde una corrección interna.
4. **Gastos y reportes.** Elige destino, categoría, importe, medio y fecha. El gasto directo se vincula al contrato. Los CSV completos se agrupan en Reportes y exportación. Los comprobantes vigentes tienen vista y descarga de un resumen comercial privado. La emisión y las bajas oficiales se administran en SUNAT.

## Cambios y migraciones

| Área | Implementación |
| --- | --- |
| Operación | `app/panel/finanzas/` contiene los formularios, búsqueda paginada, contexto remoto, cuotas, seguimiento, informes y verificación de solicitudes inciertas. |
| Contexto | `app/panel/operaciones/operations-client.tsx` enlaza las fichas de Clientes y Producción con acciones de Finanzas sujetas a permiso. |
| Importación | `app/lib/os/finance/document-import.ts`, `pdf-browser.ts` y `xml-import.ts` separan extracción, revisión y persistencia. Se conserva IGV cero frente a un valor ausente. Las bases tributarias se muestran en la vista previa. |
| API | `app/api/panel/finance/` conserva los permisos del panel y las operaciones auditadas. El original no se transfiere. Para detectar duplicados se consulta la identidad fiscal por una petición interna autenticada. |
| Informes | `app/api/panel/finance/export/` usa una única lectura para cada periodo, moneda y tipo de registro. Al exceder 5000 filas devuelve un error explícito. El resumen comercial se genera al solicitarlo, con `finance.read` y sin persistir un archivo. |

- `20261129235859_crisdal_finance_workspace.sql` agrega planes de cobro, búsquedas y revisión documental. Conserva las claves de idempotencia de la RPC atómica y admite procedencia PDF/XML. No hace backfill.
- `20261130002039_crisdal_finance_monthly_snapshot.sql` incluye la categoría opcional en gastos nuevos y la exportación de un solo snapshot. Las categorías históricas siguen sin clasificar salvo que ya exista información en el concepto.
- En un entorno aislado, aplica ambas en orden antes de probar la rama. Usa únicamente credenciales locales o de staging y un emisor sintético. Node 24 fue la versión probada.
- Si se necesita revertir tras una futura activación autorizada, revierte antes la aplicación a la versión anterior. Mantén las tablas, categorías y procedencias ya registradas. Prepara cualquier reversión de esquema en una migración futura después de respaldar y revisar filas dependientes. Quitar las nuevas procedencias de la restricción con documentos existentes puede invalidar sus datos.

## Matriz de aceptación

| Caso | Resultado y evidencia |
| --- | --- |
| A1 | SQL. Se aceptó una cotización de S/ 1000 y se repitió la misma solicitud. Una cuenta, un proyecto, ningún cobro. |
| A2–A4 | Navegador, API y PostgreSQL. Adelanto Yape de S/ 500, PDF vinculado después y pago de S/ 500 en efectivo con referencia interna. |
| A5–A6 | SQL y pruebas unitarias. Preferencia documental independiente de caja, cuotas auditadas y división exacta de S/ 499. |
| A7 | Verificación parcial. Plin autenticado y pago completo por transferencia en USD. Falta el recorrido específico de pago total por Plin desde el formulario. |
| A8 | SQL. Guardado conjunto, reversión completa ante un importe inválido y duplicado fiscal, y reintento idempotente. |
| A9 | Navegador y SQL. XML registrado sin cobro. Flujo de caja permanece separado. |
| A10–A11 | Revisión explícita para documentos de importe distinto o vínculos ambiguos. Sigue pendiente la asignación múltiple con importes. |
| A12–A13 | Pruebas de parser y navegador. IGV 0 y ausente, cantidad 1.00, concepto multilínea y totales repetidos. |
| A14 | Pruebas parciales. Se verificó el texto insuficiente con una prueba unitaria. Faltan archivos binarios representativos de escaneo y cifrado para ampliar el E2E. |
| A15 | Unitarias y navegador. Rechazo de DTD, entidades externas, tamaño/profundidad, moneda inconsistente, factura y emisor ajeno. |
| A16 | Navegador y SQL. Un PDF guardado y un XML equivalente con ceros adicionales no originan una segunda boleta. |
| A17–A19 | Navegador y SQL. Medio seleccionado por el operador y referencia separada. Fechas de emisión y pago independientes. Gastos directo y general separados por S/ 80 y S/ 25. |
| A20 | Cobertura parcial. Estados de revisión por anulaciones y devoluciones en la lógica de resumen. Falta el recorrido visual con un comprobante previamente vinculado. |
| A21–A22 | SQL y navegador. PEN/USD separados y un contrato encontrado fuera de los primeros 55. Exportación superior a 5000 devuelve un límite explícito. |
| A23–A24 | SQL y navegador. Pérdida de respuesta después del commit, verificación del registro y dos cobros concurrentes sobre un saldo insuficiente. API protegida con 401 y 403. |
| A25 | SQL y arquitectura. Un snapshot por informe y prueba del rechazo con 5001 filas. Falta un estrés sostenido de exportaciones concurrentes con cambios masivos. |
| A26 | SQL, navegador y prueba PDF. Resumen privado y multipágina para conceptos largos. La plantilla queda pendiente de revisión del propietario. |
| A27 | Revisión de código. El formulario manual pide RUC si el entorno no lo proporciona. Falta el E2E de un arranque con esa variable ausente o inválida. |
| A28 | Pruebas del parser y navegación. Advertencias por discrepancias, factura y moneda ajena. La corrección fiscal se realiza desde SUNAT. |
| A29 | Navegador. La respuesta se perdió después del commit y la verificación encontró un único cobro. Falta repetir específicamente el caso tras cerrar el formulario o cambiar de filtro. |
| A30 | Pendiente P2. Modelado de obligaciones recurrentes separadas de caja. |

Se tomaron capturas sintéticas de cobro en escritorio, vista previa PDF en móvil oscuro y XML en móvil. Los enlaces de los archivos locales se incluyen en el chat de entrega. Verificación de anchura sin desbordamiento en 320, 390, 768, 1024, 1280, 1440 y 1920 px, en claro y oscuro.

En el recorrido automatizado se midieron 2,74 s desde abrir el cobro hasta pulsar Guardar y 0,96 s desde abrir el gasto hasta confirmar su persistencia. Las mediciones corresponden a Playwright y localhost. El tiempo de operación humana queda por medir.

## Referencias

Se revisaron los repositorios de referencia sin copiar módulos. Midday tiene licencia AGPL-3.0. Summit, TaxHacker, Actual, ezBookkeeping y Greenter publican licencia MIT en las revisiones consultadas. Greenter fue referencia de dominio, sin incorporar un runtime PHP. [Midday](https://github.com/midday-ai/midday/tree/51587319f2), [Summit](https://github.com/kugie-app/summit/tree/1b0447f0a1), [TaxHacker](https://github.com/vas3k/TaxHacker/tree/97f8a59af4), [Actual](https://github.com/actualbudget/actual/tree/a02e1ccc42), [ezBookkeeping](https://github.com/mayswind/ezbookkeeping/tree/eff8452f3e), [Greenter](https://github.com/thegreenter/xml-parser/tree/f6b7a7ee04).

Dependencias incorporadas: `pdfjs-dist` Apache-2.0, `saxes` ISC y `pdf-lib` MIT.

## Pendientes

- La alta histórica conserva el formulario anterior. Falta reutilizar directamente un cliente del CRM y confirmar una regla de duplicados que no bloquee contratos legítimos.
- Falta mostrar cifras dentro de las fichas de cliente y proyecto. Las acciones actuales abren el registro contextual con contrato, plan, saldo, gastos y estado documental. Movimientos y Comprobantes conservan su filtro mensual. La búsqueda histórica de cobros existe al vincular desde un contrato.
- La conciliación admite un vínculo por boleta y marca casos ambiguos. Falta una asignación múltiple transaccional y un procedimiento para revisar históricos antes de migrar vínculos.
- El PDF comercial utiliza tipografía latina. Si un carácter del original no puede representarse, devuelve una indicación para usar el original. Falta una tipografía de mayor cobertura y la aprobación visual del propietario.
- La contadora debe confirmar requisitos de emisión y entrega, régimen y columnas definitivas. XLSX, OCR, Drive, recurrencias y banca no forman parte de esta entrega.
- La emisión se realiza en SUNAT. El PDF de Crisdal es un resumen comercial. Cualquier activación en producción y el merge requieren aprobación del propietario.
