# Revisión pública — rama parallel/public-whatsapp-featured-case
Base main: 1bc39125cb4b6fa85794a6408f64945f5b7ccda7. Exclusivamente código público y pruebas. No tocar Finanzas ni precios, no merge, no producción.
- Número principal central 51987088359, secundario 51992566725 explícito en Contacto.
- Portada, cabecera, flotante, paquetes, calendario y contacto usan la configuración; Ruta Crisdal pública usa el principal incluso si el CMS contiene el anterior (sin editar valores históricos). Promociones comerciales migran solo el destino anterior conocido, conservando texto y destinos ajenos. No se alteran datos de cobro.
- Destacado fotográfico usa el editor y repositorio existentes; consentimiento y portada obligatorios. Prioriza corporativos y excluye el destacado de la lista de tarjetas para no repetir. El CTA de caso conserva el título; formularios y galería existentes siguen disponibles. No hay fotos ni datos reales añadidos. Borrador editorial: CRISDAL_PUBLIC_CASE_DRAFT.md.
- Aviso de medición dentro del flujo, sin superposición; aceptar/rechazar y tracking permanecen sin cambios. El CTA flotante conserva su posición habitual.

## QA pendiente de entorno Next.js aislado
No acceder a una base real. Crear fixture corporativo publicado solo en una BD de QA, con tres imágenes sintéticas claramente rotuladas; otro fixture borrador debe devolver 404 y no aparecer en portada. No usar originales ni capturas de Facebook.
1. npm ci; npm run lint; npx tsc --noEmit --incremental false; npm test; npm run build.
2. Ejecutar navegador autenticado para editor en QA, y público anónimo a 390x844 y 1440x900, además de 320/768. Verificar portada → caso → consulta, galería sin autoplay ni iframe antes de interacción, seleccionar fecha → WhatsApp contextual.
3. Interceptar y abortar toda navegación a wa.me/api.whatsapp.com, sin enviar mensajes. Comprobar URL y texto decodificado, sin acceder al servicio externo. Bloquear Meta/GA en QA y no enviar consultas reales.
4. Antes de elegir cookies, verificar que aviso y flotante no intersectan el CTA visible; scroll, teclado y viewport corto. Solo necesarias / Aceptar medición; verificar que no cambia semántica de consentimiento.
5. Comprobar enlaces públicos, incluido /ruta-crisdal, promociones legacy, /contacto, /paquetes, /gracias y fallback de fecha. Confirmar números principal/secundario.
6. No publicar caso hasta subir originales y verificar permiso web; confirmar slug y descripción. No desplegar producción.
