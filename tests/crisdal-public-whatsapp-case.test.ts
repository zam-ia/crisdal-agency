import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { WHATSAPP_NUMBER, WHATSAPP_SECONDARY_NUMBER, commercialWhatsAppUrl, migrateCommercialWhatsAppDestination, PLACEMENTS } from "../app/lib/config";
import { featuredPhotoCase, portfolioCaseMessage } from "../app/lib/commercial/portfolio-public-card";
import type { PortfolioProject, PortfolioMedia } from "../app/lib/commercial/portfolio";

const photo: PortfolioMedia = {id:"cover",kind:"image",url:"https://example.invalid/qa-cover.webp",posterUrl:null,alt:"Expositor QA",orientation:"landscape",sortOrder:0,mimeType:"image/webp",width:640,height:480};
const corporate: PortfolioProject = {id:"qa",slug:"qa-corporativo",title:"Caso sintético QA",categoryId:"qa",categorySlug:"eventos-corporativos",categoryName:"Eventos corporativos",clientName:null,clientDisplayAuthorized:false,year:null,description:"Caso de ensayo, no es un trabajo real.",objective:"",serviceType:"Fotografía y video",status:"published",featured:true,coverAssetId:"cover",publishedAt:"2026-01-01T00:00:00Z",consentStatus:"verified",consentScope:"qa-scope",consentEvidenceReference:"qa-private-reference",consentAuthorizedAt:"2026-01-01T00:00:00Z",media:[photo,{...photo,id:"audience",url:"https://example.invalid/qa-audience.webp",alt:"Público QA",sortOrder:1}],createdAt:"",updatedAt:""};

test("commercial WhatsApp uses primary and preserves service message; secondary is explicit",()=>{
  assert.equal(WHATSAPP_NUMBER,"51987088359");
  assert.equal(WHATSAPP_SECONDARY_NUMBER,"51992566725");
  const message="Hola, quiero cotizar fotografía y video.\nFecha: 12/12";
  const target=new URL(commercialWhatsAppUrl(message));
  assert.equal(target.pathname,"/51987088359");
  assert.equal(target.searchParams.get("text"),message);
  assert.equal(new URL(commercialWhatsAppUrl(message,WHATSAPP_SECONDARY_NUMBER)).pathname,"/51992566725");
  assert(PLACEMENTS.includes("portfolio_case"));
});
test("legacy promotion rewriting is restricted to the exact commercial number and preserves context",()=>{
  for(const original of ["https://wa.me/51992566725?text=Foto%20%26%20video&ref=qa","https://api.whatsapp.com/send?phone=51992566725&text=Foto%20%26%20video&ref=qa"]){
    const target=new URL(migrateCommercialWhatsAppDestination(original));
    assert.equal(target.hostname==="wa.me"?target.pathname:"/"+target.searchParams.get("phone"),"/51987088359");
    assert.equal(target.searchParams.get("text"),"Foto & video");assert.equal(target.searchParams.get("ref"),"qa");
  }
  for(const original of ["https://wa.me/51911111111?text=Otro","https://example.invalid/51992566725","https://wa.me.evil.invalid/51992566725","https://api.whatsapp.com/send?phone=51992566725&phone=51911111111","https://wa.me/519925667250"]){
    assert.equal(migrateCommercialWhatsAppDestination(original),original);
  }
});
test("featured photo case prioritizes an approved corporate case and strips private metadata",()=>{
  const wedding={...corporate,slug:"qa-boda",categorySlug:"bodas"};
  const selected=featuredPhotoCase([wedding,corporate]);
  assert.equal(selected?.slug,corporate.slug);assert.equal(selected?.image,photo.url);
  assert.equal(selected?.photos.length,1);assert.doesNotMatch(JSON.stringify(selected),/qa-private-reference|qa-scope/);
});
test("drafts, revoked consent, missing authorization and non-photo covers never become featured",()=>{
  for(const invalid of [{...corporate,status:"draft" as const},{...corporate,consentStatus:"revoked" as const},{...corporate,consentAuthorizedAt:null},{...corporate,consentEvidenceReference:""},{...corporate,featured:false},{...corporate,clientName:"QA private"},{...corporate,media:[{...photo,kind:"video" as const}]},{...corporate,media:[{...photo,url:"private:qa"}]}]){
    assert.equal(featuredPhotoCase([invalid]),null);
  }
  assert.equal(featuredPhotoCase([]),null);
});
test("case CTA keeps the project title, uses event or business fields and does not submit",()=>{
  const event=portfolioCaseMessage(corporate.title,corporate.categorySlug);
  assert.match(event,/Caso sintético QA/);assert.match(event,/Cantidad aproximada de invitados/);
  const business=portfolioCaseMessage("Producción QA","fotografia-comercial");
  assert.match(business,/Objetivo de la producción/);assert.doesNotMatch(business,/invitados/);
  const url=new URL(commercialWhatsAppUrl(event));assert.equal(url.pathname,"/51987088359");assert.equal(url.searchParams.get("text"),event);
});
test("home ordering, CTA route and non-overlay consent are wired in source",()=>{
  const read=(path:string)=>readFileSync(path,"utf8");
  const home=read("app/page.tsx"),preview=read("app/ui/marketing/portfolio-preview.tsx"),detail=read("app/portafolio/[slug]/page.tsx");
  assert(home.indexOf("<PortfolioPreview")<home.indexOf("<CoverageSection"));
  assert.match(preview,/Ver caso completo/);assert.match(preview,/Cotizar un evento como este/);assert.doesNotMatch(preview,/<iframe|<video/);
  assert.match(detail,/portfolioCaseMessage\(project.title,project.categorySlug\)/);
  assert.match(detail,/redirectAfterClick=\{false\}/);
  assert.match(read("app/ui/mobile-dock.tsx"),/phone=\{WHATSAPP_NUMBER\}/);
  assert.doesNotMatch(read("app/ruta-crisdal/page.tsx"),/phone=\{content.brand.whatsappNumber\}/);
  assert.match(read("app/globals.css"),/\.consent-banner\s*\{\s*position:\s*relative/);
  assert.doesNotMatch(read("app/ui/marketing/marketing.module.css"),/body:has\(\.consent-banner\)/);
});
