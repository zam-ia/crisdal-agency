# Backlog posterior a la aceptación

Estado **PENDIENTE**. El orden prioriza pérdida de seguimiento, compromisos de caja y disponibilidad. Confirmar los problemas con el propietario durante el uso antes de abrir cada implementación.

| Orden y área | Problema a validar | Impacto | Esfuerzo | Dependencias | Riesgo |
| --- | --- | --- | --- | --- | --- |
| 1 · Comercial · Prospectos | La siguiente acción y el responsable pueden quedar fuera del registro. | Menos consultas sin respuesta. | Medio | Solicitudes, roles y reglas del propietario. | Recordatorios duplicados. |
| 2 · Comercial · Cotizaciones pendientes | Cotizaciones enviadas pueden quedar sin seguimiento visible. | Recupera oportunidades antes de vencer. | Bajo | Estados y plazos actuales. | Tratar una cotización vencida como activa. |
| 3 · Producción · Disponibilidad simultánea | La proyección de agenda por día carece de capacidad por equipo. | Evita comprometer dos coberturas incompatibles. | Alto | Turnos, capacidad, horarios de Lima. | Mostrar disponibilidad ficticia. |
| 4 · Finanzas · Obligaciones próximas | Los dueños necesitan anticipar fechas e importes exigibles. | Menos pagos tardíos y sorpresas de caja. | Medio | Vencimientos aprobados y moneda. | Alertas de obligaciones ya pagadas. |
| 5 · Producción · Entregas pendientes | Fechas y responsables de entrega pueden quedar repartidos. | Reduce retrasos. | Medio | Hitos de Producción y política de acceso. | Exponer enlaces privados o datos al cliente equivocado. |
| 6 · Finanzas · Gastos recurrentes | Capturar servicios similares todos los meses añade trabajo. | Mejora previsión y ahorra minutos por pago. | Medio | Categorías, reglas de recurrencia y confirmación humana. | Crear gastos duplicados o darlos por pagados. |
| 7 · Producción · Carga de trabajo | Hace falta comprobar si la agenda refleja horas de edición y cobertura. | Permite asignar capacidad antes de prometer. | Medio | Duraciones, tareas y dedicación. | Estimaciones tratadas como horas reales. |
| 8 · Producción · Asignación de fotógrafos y editores | Cambiar responsables requiere conocer disponibilidad y sustituciones. | Reduce conflictos y tiempo de coordinación. | Medio | Capacidad simultánea, roles y responsables. | Doble asignación. |
| 9 · Comercial · Seguimiento de clientes | Una toma de contacto, pago o entrega puede quedar sin responsable visible. | Mejora continuidad sin repetir el registro. | Medio | Ficha CRM, permisos y política de comunicación. | Notificaciones indebidas. |
| 10 · Finanzas · Tesorería | La caja histórica no indica cuánto quedará tras compromisos futuros. | Anticipa faltantes por moneda. | Alto | Obligaciones, saldos y periodos acordados. | Confundir proyección con saldo disponible. |
| 11 · Finanzas · Rentabilidad por proyecto | El coste operativo puede excluir gastos sin vínculo o repartos indirectos. | Mejora decisiones sobre paquetes y margen. | Medio | Gasto directo, asignaciones y criterio contable. | Dar precisión ficticia a repartos. |
| 12 · UX · Menos clics | El propietario podría repetir varias navegaciones por operación. | Reduce tiempo en móvil. | Bajo | Medir los recorridos A–D. | Ocultar avisos o pasos críticos. |
| 13 · UX · Registro rápido | Teclado y campos de detalle pueden retrasar un cobro simple. | Facilita registrar durante eventos. | Medio | Prueba física, protección de borradores e idempotencia. | Guardar con cuenta o moneda errónea. |
| 14 · UX · Acciones contextuales | La acción siguiente puede quedar fuera de la ficha donde surge. | Reduce búsquedas y cambios de pantalla. | Bajo | Acciones y capacidades existentes. | Duplicar rutas con permisos distintos. |
| 15 · UX · Datos repetidos | La aceptación debe detectar dónde aún se reingresan importes o cliente. | Mejora consistencia entre módulos. | Medio | Identidad CRM, contrato e importación revisada. | Sobrescribir datos documentales independientes. |
| 16 · Comercial · Conversión por canal | Hay que comprobar cuántos prospectos conservan fuente hasta la aceptación. | Permite orientar inversión de captación. | Medio | Consentimiento, atribución y estados comerciales. | Atribución duplicada o datos incompletos. |
| 17 · Finanzas · Automatización documental | PDF y XML requieren revisión humana y algunos campos llegan vacíos. | Reduce digitación y correcciones. | Medio | Muestras autorizadas, checklist contable y validaciones actuales. | Rellenar impuestos o identidad con valores supuestos. |
| 18 · Finanzas · Conciliación futura | El cotejo con fuentes externas puede seguir siendo manual. | Detecta diferencias de pago y documentación. | Alto | Formatos aprobados y control de duplicados. | Emparejar importes similares con movimientos equivocados. |
