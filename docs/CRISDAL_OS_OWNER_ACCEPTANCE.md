# Ensayo del propietario

Abre el [ensayo local de Finanzas](http://127.0.0.1:55485/finanzas-rc) en Chrome o Edge desde este equipo. Usa PEN, fecha de hoy y los ejemplos de esta guía. Descarga la [boleta XML sintética](../tests/fixtures/finance-rc/boleta-ensayo.xml) para el primer recorrido. La aprobación del propietario está **PENDIENTE**.

## A · De cotización a saldo pagado

1. En **Cotizaciones**, acepta **Por probar · aceptar cotización S/690**. Abre **Finanzas → Por cobrar** y busca el mismo nombre. El saldo es S/690 y el cobro acumulado es S/0.
2. Elige **Registrar adelanto**. Escribe S/100 por Yape y en **Concepto y referencia** coloca `QA-A-100` como referencia. Marca **Registrar también la boleta emitida en SUNAT**, importa el XML y confirma la vista previa. Conserva la fecha de emisión del XML y guarda con **Guardar cobro y boleta**. El saldo queda en S/590 y la referencia Yape permanece en el pago.
3. Desde el contrato, usa **Registrar gasto**, selecciona **Directo**, elige una categoría y registra S/40. Luego pulsa **Cobrar saldo** y guarda S/590 en efectivo con la referencia vacía.
4. Abre **Clientes → Cliente de ensayo · RC** y **Producción** para verificar el mismo proyecto. El contrato muestra S/690 cobrados, saldo S/0 y el gasto directo por separado. El cobro en efectivo tiene una referencia que empieza por `EF-`.

## B · Dos pagos y un recibo por honorarios

1. En **Por cobrar**, busca **Cobertura de ensayo · S/690**. Registra dos gastos directos de **Edición**, S/35 y S/65. En **Concepto y referencia**, pon los conceptos **Ensayo B · editor 1** y **Ensayo B · editor 2**.
2. En **Movimientos**, agrega un **Comprobante de gasto** al primer pago. Usa **Recibo por honorarios**, proveedor **Editor de ensayo**, identificación `10000000001`, serie `E001`, número `000202`, fecha de hoy y total S/100. Elige **Revisado** y guarda. En el segundo pago repite los datos fiscales, selecciona el **Comprobante existente** y confirma la asociación.
3. Abre **Reportes y exportación → Informe completo · XLSX**. En **Gastos**, filtra los dos conceptos y comprueba S/35 + S/65. En **Comprobantes de compra**, identifica el documento compartido y comprueba que su importe documentado suma S/100 una sola vez.

## C · Cobro antes del comprobante

1. Busca **Por probar · comprobante después** en **Por cobrar**. Registra un abono de S/20 por Plin, referencia `QA-C-20`, dejando la casilla de boleta sin marcar. El contrato muestra **Comprobante pendiente de revisar**.
2. En **Movimientos**, abre el cobro y usa **Registrar boleta de este cobro**. Ingresa `EB01-0022`, RUC emisor de ensayo `10000000001` y S/20. En **Comprobantes**, verifica que la ficha indica **Cobro relacionado**. En la hoja **Conciliación** del XLSX, verifica el estado actualizado. El cobro sigue sumando S/20 una sola vez.

## D · Recuperar un guardado incierto

1. Busca **Por probar · guardado incierto** en **Por cobrar**. Guarda un abono de S/10 por Yape y en **Concepto y referencia** coloca `QA-CORTE-001` como referencia. El ensayo interrumpe la primera respuesta después de que la base confirma el registro.
2. Abre el [ensayo](http://127.0.0.1:55485/finanzas-rc) en otra pestaña y pulsa **Verificar guardado**. La pantalla debe confirmar el registro. En **Movimientos** comprueba que `QA-CORTE-001` aparece una vez y el saldo bajó S/10. Si repites el recorrido, usa otro sufijo.

Anota qué escenario completaste, cualquier diferencia y el tiempo aproximado de cada recorrido.
