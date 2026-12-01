/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import {portfolioCaseMessage,type PublicPortfolioCard,type FeaturedPhotoCase} from "../../lib/commercial/portfolio-public-card";
import {publicSite} from "../../lib/public-site-content";
import {WhatsAppLink} from "../whatsapp-link";
import {SectionHeading,marketingStyles as styles} from "./marketing-shell";
import focus from "./home-focus.module.css";

export function PortfolioPreview({projects,featured=null}:{projects:readonly PublicPortfolioCard[];featured?:FeaturedPhotoCase|null}){
 return <section className={`${styles.portfolioSection} ${focus.portfolio}`} aria-label="Portafolio de eventos">
  <SectionHeading eyebrow="Portafolio de eventos" title="Así se ve nuestro trabajo." description={projects.length||featured?"Explora historias reales de los eventos que hemos documentado.":undefined}/>
  {featured&&<article className={focus.featuredCase} aria-label="Caso destacado">
    <Link href={`/portafolio/${featured.slug}`} className={focus.featuredImages} aria-label={`Ver caso completo: ${featured.title}`}>
      <img className={focus.featuredCover} src={featured.image} alt={featured.alt} loading="lazy" decoding="async"/>
      {featured.photos.length>0&&<div className={focus.featuredThumbnails}>{featured.photos.map(photo=><img key={photo.id} src={photo.url} alt={photo.alt} loading="lazy" decoding="async"/>)}</div>}
    </Link>
    <div className={focus.featuredCopy}><p className={focus.featuredLabel}>Caso destacado · {featured.categoryName}</p><h3>{featured.title}</h3><p>{featured.description}</p>
      <div className={focus.portfolioActions}><Link href={`/portafolio/${featured.slug}`} className={styles.primaryButton}>Ver caso completo</Link>
        <WhatsAppLink className={styles.secondaryButton} placement="portfolio_case" eventName="click_whatsapp_featured_case" phone={publicSite.brand.whatsapp} message={portfolioCaseMessage(featured.title,featured.categorySlug)} redirectAfterClick={false}>Cotizar un evento como este</WhatsAppLink></div>
    </div>
  </article>}
  {projects.length?<><div className={focus.samples}>{projects.map(project=><Link href={`/portafolio/${project.slug}`} className={focus.sample} key={project.slug}>
    <div className={focus.sampleVisual}>{project.image?<img src={project.image} alt="" loading="lazy" decoding="async"/>:<span>{project.hasSocial?"Publicación social":"Ver detalles del trabajo"}</span>}</div>
    <div className={focus.sampleCopy}><span>{project.categoryName}{project.hasVideo?" · Video":project.hasSocial?" · Redes sociales":""}</span><h3>{project.title}</h3><p>{project.serviceType}</p><span className={focus.sampleAction}>Ver trabajo <span aria-hidden="true">↗</span></span></div>
   </Link>)}</div><div className={focus.portfolioActions}><Link href="/portafolio" className={styles.secondaryButton}>Ver portafolio completo</Link></div></>:featured?<div className={focus.portfolioActions}><Link href="/portafolio" className={styles.secondaryButton}>Ver portafolio completo</Link></div>:<div className={focus.emptyPreview}>
   <p>Estamos preparando nuestra selección de trabajos. Cuéntanos cómo será tu evento para solicitar referencias relacionadas.</p>
   <p className={focus.eventTypes}>Bodas · Quinceaños · Eventos corporativos · Celebraciones</p>
   <div className={focus.portfolioActions}><WhatsAppLink className={styles.primaryButton} placement="portfolio_empty" eventName="click_whatsapp_portfolio" phone={publicSite.brand.whatsapp} message={publicSite.messages.events} redirectAfterClick={false}>Solicitar referencias</WhatsAppLink><Link href="/portafolio" className={styles.secondaryButton}>Ver portafolio</Link></div>
  </div>}
 </section>
}
