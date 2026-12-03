import type { PortfolioProject } from "./portfolio";

export function portfolioCover(project: PortfolioProject) {
  return project.media.find((item) => item.id === project.coverAssetId) ?? project.media[0];
}

export function toPublicPortfolioCard(project: PortfolioProject) {
  const asset = portfolioCover(project);
  return {
    slug: project.slug, title: project.title, categorySlug: project.categorySlug,
    categoryName: project.categoryName, serviceType: project.serviceType,
    year: project.year, featured: project.featured,
    image: asset ? asset.kind === "image" ? asset.url : asset.posterUrl : null,
    hasPhoto: project.media.some((item) => item.kind === "image" || (item.kind === "social" && (item.contentType === "photo" || item.contentType === "carousel"))),
    hasVideo: project.media.some((item) => item.kind === "video" || (item.kind === "social" && (item.contentType === "reel" || item.contentType === "video"))),
    hasSocial: project.media.some((item) => item.kind === "social"),
  };
}

export type PublicPortfolioCard = ReturnType<typeof toPublicPortfolioCard>;

export function portfolioDetailMedia(project: PortfolioProject) {
  const cover = portfolioCover(project);
  if (!cover) return [];
  const remaining = project.media.filter((item) => item.id !== cover.id);
  return cover.kind === "image" ? remaining : [cover, ...remaining];
}

/** Highlight only a photo-first case explicitly featured by the existing editor.
 * Repository already filters publication and media permissions; recheck the
 * project-level gate here so a draft cannot accidentally become a highlight.
 */
export function featuredPhotoCase(projects: readonly PortfolioProject[]) {
  const candidates = projects.filter(project => project.featured && project.status === "published" &&
    project.consentStatus === "verified" && Boolean(project.consentAuthorizedAt) &&
    Boolean(project.consentScope.trim()) && Boolean(project.consentEvidenceReference.trim()) &&
    (!project.clientName || project.clientDisplayAuthorized) &&
    project.media.some(item => item.id === project.coverAssetId && item.kind === "image" && !item.url.startsWith("private:")));
  const project = candidates.find(item => item.categorySlug === "eventos-corporativos") ?? candidates[0];
  if (!project) return null;
  const cover = project.media.find(item => item.id === project.coverAssetId && item.kind === "image")!;
  return { ...toPublicPortfolioCard(project), image: cover.url, alt: cover.alt,
    description: project.description, photos: project.media.filter(item => item.kind === "image" &&
      item.id !== cover.id && !item.url.startsWith("private:")).slice(0, 2).map(item => ({ id:item.id, url:item.url, alt:item.alt })) };
}
export type FeaturedPhotoCase = NonNullable<ReturnType<typeof featuredPhotoCase>>;

export function isEventPortfolioCategory(category: string) {
  return /boda|quince|evento|bautizo|pedida|sesion|celebracion|behind/i.test(category.normalize("NFD").replace(/[\u0300-\u036f]/g, ""));
}
export function portfolioCaseMessage(title: string, category = "eventos") {
  const reference = title.replace(/\p{Cc}/gu, " ").trim().slice(0, 180);
  const introduction = `Hola, vi el caso «${reference}» en el portafolio de Crisdal Agency`;
  return isEventPortfolioCategory(category)
    ? introduction + " y quiero cotizar una cobertura similar.\n\nTipo de evento:\nFecha aproximada:\nLugar:\nCantidad aproximada de invitados:"
    : introduction + " y quiero cotizar una producción similar.\n\nTipo de servicio:\nObjetivo de la producción:\nFecha aproximada:\nLugar:";
}
