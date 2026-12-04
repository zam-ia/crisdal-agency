# Aceptación en Android e iPhone

Estado **NO EJECUTADO** en dispositivos físicos. Ejecutar la misma lista en Chrome Android y Safari iOS. Anotar dispositivo, versión, resultado, hora de Lima y captura sin datos sensibles.

| Control | Pasos y resultado esperado |
| --- | --- |
| HTTPS | Abrir el dominio privado de ensayo, verificar certificado válido y confirmar que `window.isSecureContext` es verdadero. |
| Web Locks y almacenamiento | Confirmar `navigator.locks.request` y que `localStorage` permite guardar y borrar una clave de prueba. En dos pestañas verificar que la segunda conserva el aviso y la acción para recuperar. Si una capacidad no está disponible, la lectura sigue operativa y la escritura queda bloqueada con un aviso. |
| Archivos | Seleccionar un PDF sintético local y un XML sintético con el selector del teléfono. Revisar la vista previa, campos, importes y fecha. |
| Teclado y formularios | Editar importe, fecha, serie y referencia. Verificar teclado decimal, selector nativo, foco, acciones accesibles, ausencia de solapamiento y confirmación antes de descartar. |
| Claro y oscuro | Cambiar el tema con teclado abierto y cerrado. Revisar etiquetas, avisos, pestañas, campos y confirmaciones, en vertical y horizontal. |
| Recuperación | Ejecutar el escenario D sintético. Verificar desde la segunda pestaña y cotejar que la referencia figura una vez. |
| WhatsApp | Usar la consulta de fecha y revisar número y texto antes de continuar. Si abre WhatsApp, volver sin pulsar Enviar. Probar el acceso secundario en Contacto. |

## Entorno HTTPS propuesto

Crear un proyecto Supabase de QA con las migraciones del release y datos ficticios, con credenciales y usuarios exclusivos. Conectar un proyecto Vercel separado a una revisión fija de QA y restringir su URL HTTPS con protección de acceso. Aprovisionar un usuario propietario sintético para las dos personas que prueben, con enlaces y archivos de ensayo. Para simular D, habilitar la interrupción solo en el proxy de QA y verificar el guardado en su base aislada. Revocar los accesos al terminar y conservar únicamente evidencia sintética. El ensayo de Windows sigue en loopback. El staging HTTPS está **PENDIENTE** de entorno autorizado y teléfonos.
