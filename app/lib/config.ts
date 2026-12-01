export const PIXEL_ID = "3971063776548749";
export const OFFER_EVENT_DATA = {
  content_name: "Sistema de Captación Directa",
  content_category: "Contenido, Meta Ads y WhatsApp",
};
export const PUBLIC_EVENT_DATA = {
  content_name: "Crisdal Agency | Producción audiovisual",
  content_category: "Producción audiovisual",
};
export function eventDataForPath(path: string) {
  return path.startsWith("/ruta-crisdal") ? OFFER_EVENT_DATA : PUBLIC_EVENT_DATA;
}
export const SITE_URL = "https://crisdal-agency.vercel.app";
export const WHATSAPP_NUMBER = "51987088359";
export const WHATSAPP_SECONDARY_NUMBER = "51992566725";

/** Public commercial links only. Do not apply to payment or other brands' contacts. */
export function commercialWhatsAppUrl(message: string, phone = WHATSAPP_NUMBER) {
  return `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
}

/** Keep the message and query intact; only migrate a known legacy commercial destination. */
export function migrateCommercialWhatsAppDestination(value: string) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return value;
    if (url.hostname === "wa.me" && url.pathname.replace(/\/$/, "") === "/" + WHATSAPP_SECONDARY_NUMBER) {
      url.pathname = "/" + WHATSAPP_NUMBER;
      return url.href;
    }
    if (url.hostname === "api.whatsapp.com" && url.pathname === "/send" &&
        url.searchParams.getAll("phone").length === 1 && url.searchParams.get("phone") === WHATSAPP_SECONDARY_NUMBER) {
      url.searchParams.set("phone", WHATSAPP_NUMBER);
      return url.href;
    }
  } catch { /* Leave unrelated or invalid destinations unchanged. */ }
  return value;
}

export const WHATSAPP_MESSAGE =
  "Hola, vi la landing de Crisdal Agency. Quiero saber qué ruta de captación encaja con mi negocio.";
export const WHATSAPP_URL = commercialWhatsAppUrl(WHATSAPP_MESSAGE);
export const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;
export const PLACEMENTS = [
  "header",
  "hero",
  "plan_420",
  "plan_820",
  "plan_1500",
  "final",
  "sticky",
  "thanks",
  "public_header",
  "content_hero",
  "events_hero",
  "content_page",
  "events_page",
  "events_section",
  "photography",
  "portfolio_empty",
  "portfolio_case",
  "public_date_fallback",
  "public_packages_fallback",
  "public_final",
  "plan_impulso",
  "plan_crecimiento",
  "plan_dominio-digital",
  "event_momento",
  "event_historia",
  "event_cinema",
  "contact_content",
  "contact_photography",
  "contact_events",
  "contact_general",
] as const;
export type Placement = (typeof PLACEMENTS)[number];
