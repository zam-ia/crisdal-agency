# Revisión pública — rama parallel/public-whatsapp-featured-case
Base main: 1bc39125cb4b6fa85794a6408f64945f5b7ccda7. Exclusivamente código público y pruebas. No tocar Finanzas ni precios, no merge, no producción.
- Número principal central 51987088359, secundario 51992566725 explícito en Contacto.
- Portada, cabecera, flotante, paquetes, calendario y contacto usan la configuración; Ruta Crisdal pública usa el principal incluso si el CMS contiene el anterior (sin editar valores históricos). Promociones comerciales migran solo el destino anterior conocido, conservando texto y destinos ajenos. No se alteran datos de cobro.
- Destacado fotográfico usa el editor y repositorio existentes; consentimiento y portada obligatorios. Prioriza corporativos y excluye el destacado de la lista de tarjetas para no repetir. El CTA de caso conserva el título; formularios y galería existentes siguen disponibles. No hay fotos ni datos reales añadidos. Borrador editorial: CRISDAL_PUBLIC_CASE_DRAFT.md.
- Aviso de medición dentro del flujo, sin superposición; aceptar/rechazar y tracking permanecen sin cambios. El CTA flotante conserva su posición habitual.

## Protocolo de QA en Next.js aislado
No acceder a una base real. Crear fixture corporativo publicado solo en una BD de QA, con tres imágenes sintéticas claramente rotuladas; otro fixture borrador debe devolver 404 y no aparecer en portada. No usar originales ni capturas de Facebook.
1. npm ci; npm run lint; npx tsc --noEmit --incremental false; npm test; npm run build.
2. Ejecutar navegador autenticado para editor en QA, y público anónimo a 390x844 y 1440x900, además de 320/768. Verificar portada → caso → consulta, galería sin autoplay ni iframe antes de interacción, seleccionar fecha → WhatsApp contextual.
3. Interceptar y abortar toda navegación a wa.me/api.whatsapp.com, sin enviar mensajes. Comprobar URL y texto decodificado, sin acceder al servicio externo. Bloquear Meta/GA en QA y no enviar consultas reales.
4. Antes de elegir cookies, verificar que aviso y flotante no intersectan el CTA visible; scroll, teclado y viewport corto. Solo necesarias / Aceptar medición; verificar que no cambia semántica de consentimiento.
5. Comprobar enlaces públicos, incluido /ruta-crisdal, promociones legacy, /contacto, /paquetes, /gracias y fallback de fecha. Confirmar números principal/secundario.
6. No publicar caso hasta subir originales y verificar permiso web; confirmar slug y descripción. No desplegar producción.

## Evidencia independiente
- En dc25573b55f2f78c5dce054d2dd295a7c52d4272, Vercel reportó build exitoso (https://vercel.com/zam-ias-projects/crisdal-agency/FHwef9fsppR1Xtrbe7nhFmKNDhho). El commit posterior corrige además el dock móvil de Ruta Crisdal; verificar su propio estado.
- Node 22.16.0: cinco pruebas focalizadas aprobadas, ejecutadas sobre copias locales con hash git coincidente de config.ts (a311c366cd75dde839c63bff57ebf8734325eb29) y portfolio-public-card.ts (a164c8ac0db15d1848d15cb644287c00b6a710be): principal/secundario, migración de destino, selección corporativa, exclusión de borradores y mensaje contextual. No se ejecutó la suite completa; el contenedor no resolvió github.com ni dispone de dependencias Next.js. No se enviaron mensajes.

## Ensayo visual independiente (no Next.js)
Chromium 320×640, 390×844, 768×900 y 1440×900: 4/4 PASS para enlace al caso, ancho sin overflow, aviso sin superposición y CTA con texto/teléfono correctos. El navegador del contenedor bloqueó navegación por política, incluso a loopback (ERR_BLOCKED_BY_ADMINISTRATOR); se cargaron dos documentos HTML sintéticos con set_content y se interceptaron clics antes de navegar, sin tráfico externo. Se usaron los selectores CSS del nuevo destacado y una maqueta de contorno; NO son capturas del preview ni prueba E2E de Next. No se envió mensaje, no se usaron fotografías reales. Las cuatro capturas (portada y caso a 390 y 1440 px) y logs se entregan como archivos en el chat del propietario, no como imágenes públicas del proyecto. Pendiente ejecutar recorrido real en staging aislado, comprobar cookies/tracking y adjuntar capturas reales antes de publicar.

## Recorrido en el Next.js real

Se incorporó `main` al candidato público conservando ambos historiales. El caso publicado de QA, un caso borrador y una promoción histórica viven en PostgreSQL aislado. Para repetir, crear `crisdal_public_acceptance` en PostgreSQL 17 de ensayo en `127.0.0.1:55482`, aplicar el bootstrap y las migraciones, y ejecutar `node tests/fixtures/public-acceptance.mjs` con Playwright y PostgREST. El arnés genera los medios rotulados y corta el tráfico externo.

Chrome para Windows 158.0.8127.107 verificó 11 rutas. Pasaron la portada con caso antes de coberturas, ficha, consulta contextual con fecha, promoción histórica, canal secundario exclusivo en Contacto y borrador con HTTP 404. Se interceptaron los dos destinos con el principal y el mensaje decodificado. Se verificó el aviso en flujo y su control de 44 px a 320, 375, 390, 430, 768, 1024, 1280, 1440 y 1920 px. En el recorrido con solo cookies necesarias no se observó disparo de medición.

Capturas del aplicativo con datos y láminas sintéticas: [destacado](evidence/public-acceptance/portada-destacado.png), [caso](evidence/public-acceptance/caso-corporativo.png) y [consulta](evidence/public-acceptance/consulta-contextual.png).

La [ejecución integral en GitHub Actions](https://github.com/zam-ia/crisdal-agency/actions/runs/47223205749) aprobó lint, 165 pruebas, build, TypeScript y PostgreSQL aislado en el árbol de aplicación de `6c763e1d995f48a7f107c71c31f0cfe8c0499eae`.

Quedan la validación en teléfonos físicos, la medición con proveedores habilitados y la revisión de originales y autorización web. Este PR conserva el estado de borrador.
