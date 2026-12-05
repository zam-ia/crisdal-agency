# Usuarios, roles y asignaciones · Crisdal OS

Rama `feature/crisdal-user-access-management`, basada en `main` en `0076d45`. El candidato se valida con identidades, proyectos, eventos e importes sintéticos en loopback. El alcance de esta revisión incluye código, migración incremental y pruebas. La activación de sistemas productivos requiere autorización.

## Uso del módulo

1. En **Usuarios y accesos**, abre **Crear usuario**. Ingresa nombre, correo, cargo, tipo de colaborador y teléfono opcional.
2. Elige acceso total delegado, un perfil predefinido, permisos personalizados o trabajos asignados. Revisa los módulos y marca las acciones permitidas. La matriz muestra los permisos efectivos que se guardarán.
3. En **Confirmación**, revisa el resumen, confirma el cambio con tu contraseña actual y crea la cuenta. El perfil queda pendiente hasta que su titular configure la contraseña mediante el enlace de correo.
4. En la ficha, usa **Editar acceso**, **Historial** o **Más acciones**. Desde allí puedes reenviar o cancelar una invitación, enviar recuperación, revocar sesiones, desactivar y reactivar. El correo es la identidad nominal y permanece fijo en la ficha.
5. En **Producción**, abre **Asignar equipo** en la ficha del proyecto. Elige un colaborador activo de alcance asignado, función, horario de agenda si corresponde, ubicación e indicaciones. Puedes añadirle una tarea mediante el flujo de Producción.

El directorio tiene búsqueda, filtros y paginación. El último inicio se calcula de las sesiones existentes y muestra «Sin registro» cuando no hay eventos de sesión. Cancelar una invitación conserva su registro y bloquea su activación. La reactivación se aplica a colaboradores previamente habilitados.

## Perfiles y permisos

Los roles históricos `owner`, `administration`, `production`, `finance` y `commercial` conservan sus accesos. Los perfiles operativos nuevos son plantillas editables para administrador general, gerente, asistente, asesor comercial, coordinador, fotógrafo, filmmaker, editor y contador. Los perfiles asignados habilitan únicamente los permisos de alcance. El contador parte con consulta y exportación. El acceso total delegado parte con los permisos de los módulos compatibles. Usuarios y auditoría requieren una concesión expresa del propietario.

| Módulo | Controles disponibles |
| --- | --- |
| Clientes | Directorio sin contactos, acceso adicional a teléfono, correo, notas e historial, y gestión del CRM. La búsqueda respeta el mismo alcance. |
| Cotizaciones | Consulta, gestión comercial y aceptación. Aceptar exige gestión, permiso expreso de aceptación y escritura financiera con Finanzas habilitado. |
| Agenda | Consulta general, gestión de eventos y disponibilidad, o agenda de trabajos expresamente asignados. |
| Producción | Consulta y gestión generales o consulta de proyectos y actualización de tareas propias. Se excluyen los datos del contrato y las notas generales de Producción en la proyección asignada. |
| Finanzas | Consulta, exportación oficial del panel, gestión del libro y registro aislado de gastos fijos o generales sin acceder al libro. Los gastos vinculados a contratos y las correcciones se conservan en el recorrido financiero completo. |
| Portafolio | Crear y editar textos de borradores propios, o administración completa de publicaciones autorizadas. El acceso de borradores excluye medios, fichas ajenas y publicación. |
| Paquetes y promociones | Permisos del catálogo y de promociones existentes. La gestión completa de paquetes incluye modificación de precios. |
| Usuarios y auditoría | Administrar colaboradores subordinados dentro de la autoridad concedida y consultar el historial autorizado. La auditoría carece de edición o borrado desde el panel. |

Las prestaciones que comparten una misma operación de negocio se indican agrupadas en la matriz. El CMS histórico conserva su acceso separado. Quedan fuera de la matriz comercial el archivo definitivo de clientes y los flujos futuros de permisos por tipo de comprobante, de entrega y de publicación web. La plantilla personalizada permite retirar todos los permisos de un módulo.

## Autorización, identidad y recuperación

- PostgreSQL resuelve el acceso efectivo a partir de los roles históricos o de la lista individual. Una capacidad ausente queda denegada. Una sesión válida y un perfil activo son obligatorios. Las rutas privadas y las RPC invocan las comprobaciones del servidor. Las tablas y RPC nuevas carecen de permisos directos para `anon` y `authenticated`.
- El modo asignado excluye capacidades globales. El servidor selecciona por asignación y devuelve título, etapa, fecha límite, instrucciones y tareas propias. El permiso de agenda habilita ubicación y horario vinculado. Las notas generales, contactos del CRM, identificadores tributarios, importes y documentos quedan fuera de esta respuesta. Cambiar un UUID no amplía el acceso.
- Los perfiles individuales se guardan con el rol interno `managed`, sin capacidades propias de rol, y un rol visible separado. Una versión antigua que solo reconoce los roles históricos rechaza esos perfiles. Los perfiles legados y sus sesiones siguen en su modelo original hasta que se editen.
- El alta reserva un perfil inactivo con correo normalizado e ID de solicitud estable. El proveedor crea una identidad mediante su API administrativa. PostgreSQL enlaza esa identidad al perfil al recibir `app_metadata` del proveedor dentro de la misma transacción de Auth. Si se pierde la respuesta después de la creación, la ficha conserva el vínculo y el reenvío reutiliza la identidad. Un correo previamente asociado a otra identidad queda en conflicto para revisión manual.
- Los cambios de acceso tienen revisión optimista. El servidor reautentica a quien administra sin reemplazar su sesión. SQL comprueba la autoridad de nuevo bajo un bloqueo transaccional, protege al propietario, impide cambios sobre uno mismo y limita a los delegados a subordinados creados por ellos. Los cambios se registran en `crisdal_os_audit_events`. El cambio de permisos, la baja y la revocación cierran las sesiones internas de inmediato.
- La API de activación verifica el enlace de Supabase, comprueba su perfil, establece la contraseña en Auth y revoca las sesiones internas previas. El nuevo usuario ingresa por el formulario habitual. Las contraseñas, los enlaces y los tokens carecen de almacenamiento en las tablas o auditoría de Crisdal OS.

### Correo y SMTP

1. Configura SMTP en un proyecto Supabase aislado con un buzón de ensayo y acceso limitado. Verifica el dominio de envío, límites y caducidad según el proveedor.
2. Incluye la URL HTTPS exacta del panel en la lista de redirecciones de Supabase. Define `CRISDAL_OS_ACCESS_ORIGIN` solo en el servidor, con el origen HTTPS y sin ruta.
3. Usa la plantilla de recuperación de Supabase con un enlace al fragmento de la página. Por ejemplo, `<a href="{{ .RedirectTo }}#token_hash={{ .TokenHash }}">Configurar contraseña en Crisdal OS</a>`. El fragmento evita incluir el identificador del enlace en la petición inicial de la página. Revisa los límites de reenvío y el estado del último envío en la ficha.
4. Prueba creación, enlace caducado, reenvío, cancelación y recuperación. «Envío aceptado» confirma la respuesta del proveedor. La recepción debe comprobarse en el buzón de ensayo.

Fuentes del proveedor para el [alta administrativa](https://supabase.com/docs/reference/javascript/auth-admin-createuser), [recuperación](https://supabase.com/docs/reference/javascript/auth-resetpasswordforemail) y [plantillas de correo](https://supabase.com/docs/guides/auth/auth-email-templates).

Si falla una invitación, conserva la ficha pendiente, revisa el error y usa **Reenviar invitación**. Si el perfil o la revisión cambiaron, recarga la ficha. Ante una baja, las asociaciones históricas se conservan. Si existe un enlace de Storage emitido por otra función, su validez sigue el vencimiento del proveedor. Mantener las entregas privadas deshabilitadas hasta completar una política de revocación y carga por asignación. El perfil Editor puede gestionar sus tareas. La carga de entregables de ese perfil queda **BLOQUEADA** hasta contar con controles de Storage para ese alcance.

## Migración y controles

La única migración nueva es `20261205000141_crisdal_user_access_management.sql`. Añade campos de acceso al perfil existente, capacidades, registro de asignación y RPC protegidas. Las funciones financieras relevantes cambian sus cláusulas de autorización. Conservan contabilidad, transacciones, reglas de reintento y el bloqueo de solo lectura. Las migraciones anteriores se mantienen intactas.

La promoción futura debe confirmar compatibilidad del esquema, respaldos y corrección del enlace de correo en un proyecto aislado. Aplicar el cambio de esquema antes de desplegar este frontend en el mismo entorno. Un rollback de frontend conserva el acceso de los perfiles históricos y deniega temporalmente el de perfiles individuales. No reasignar perfiles restringidos a roles históricos como método de recuperación. Revisar previamente posibles duplicados de correo por mayúsculas, ya que la migración los rechaza en lugar de fusionarlos.

### Evidencia técnica

- PostgreSQL 17.12 aislado. 20 migraciones desde base nueva, cinco suites SQL financieras, nueva suite de autorización y 28 aserciones pgTAP de RLS heredada.
- Pasaron `npm ci`, lint, TypeScript, build, 162 pruebas JavaScript y la prueba de concurrencia de Finanzas 2.1. Supabase Advisors no devolvió hallazgos nuevos de seguridad en la base aislada limpia. Reportó la ubicación histórica de `pgcrypto` en el esquema público.
- La suite SQL cubre límites de delegación, rol interno sin privilegios en aplicaciones antiguas, perfiles pendientes, enlace de identidad, revisiones, revocación, lectura de recursos asignados, gastos restringidos y bloqueo financiero.
- El arnés `tests/fixtures/user-access/browser.mjs` pasó en Chrome 158 con Next.js, PostgREST y PostgreSQL reales. Emula el transporte y las respuestas de Supabase Auth y su bandeja de correo. Verificó 320, 375, 390, 430, 768, 1024, 1280, 1440 y 1920 px, con capturas en ambos temas. El proyecto objetivo se fija a `crisdal_access_review` en `127.0.0.1:55492` y los servicios se enlazan a loopback.
- Para reproducir, inicializa la base dedicada con `tests/fixtures/finance-rc/bootstrap.sql` y las migraciones. Usa `ACCESS_PSQL`, `ACCESS_POSTGREST`, `ACCESS_PLAYWRIGHT`, `ACCESS_CHROMIUM` y opcionalmente `ACCESS_CAPTURE_DIR`. Ejecuta `node tests/fixtures/user-access/browser.mjs` en un checkout sin archivos de entorno.

### Escenarios de aceptación y límites

| Caso | Comprobación |
| --- | --- |
| A y J · Administración y propietario | El propietario puede gestionar perfiles subordinados. Un delegado no puede alterar su propio acceso o el del propietario. |
| B · Fotógrafo | Fecha, horario, ubicación e instrucciones de la asignación. Solicitar un proyecto ajeno devuelve una respuesta sin datos. |
| C · Editor | Dos proyectos y tarea propia. Las tareas ajenas se rechazan. Carga de entregables bloqueada. |
| D · Contador | Lectura y XLSX. Registro, corrección y anulación se rechazan. |
| E · Asesor | Gestión de propuestas sin escritura financiera ni aceptación protegida. |
| F · Personalizado | Directorio de clientes y agenda. Acceso a contactos y demás módulos excluido. |
| G y H · Sesión y permisos | Baja bloquea el acceso posterior. Las rutas y RPC verifican autoridad. |
| I · Concurrencia | Un único alta por correo, revisión obsoleta rechazada y recuperación tras perder la respuesta de creación en Auth. |

SMTP real, entrega a buzón externo y dispositivos físicos requieren validación posterior. El ensayo usa únicamente identidades ficticias. El despliegue productivo, el correo real y la migración productiva quedan fuera de esta revisión.

### Capturas del ensayo

1. [Directorio de usuarios](evidence/user-access/01-directorio.jpg)
2. [Creación de cuenta](evidence/user-access/02-crear.jpg)
3. [Selección del perfil](evidence/user-access/03-perfil.jpg)
4. [Permisos personalizados en modo oscuro móvil](evidence/user-access/04-permisos-movil.jpg)
5. [Agenda de una colaboradora restringida](evidence/user-access/05-cuenta-restringida.jpg)
6. [Asignación desde Producción](evidence/user-access/06-asignacion.jpg)
7. [Confirmación de desactivación](evidence/user-access/07-desactivacion.jpg)
