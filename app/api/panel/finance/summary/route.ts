import path from "node:path";
import { readFile } from "node:fs/promises";
import sharp from "sharp";
import { z } from "zod";
import { authorizePanelApi } from "../../../../lib/commercial/api-auth";
import { getSupabaseAdmin } from "../../../../lib/supabase-admin";
import { renderCommercialSummary } from "../../../../lib/os/finance/commercial-summary";
import type { FinanceVoucher } from "../../../../lib/os/finance/operations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const input = z.object({ id:z.uuid(), preview:z.enum(["1"]).optional() });
const fail = (error:string,status:number) => Response.json({error},{status,headers});

export async function GET(request:Request) {
  const auth = await authorizePanelApi(request,"finance.read");
  if ("response" in auth) return auth.response;
  const query = input.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!query.success) return fail("Comprobante inválido.",422);
  if (!query.data.preview && !auth.session.capabilities.includes("finance.export")) return fail("Exportación no autorizada.",403);
  try {
    const {data,error} = await getSupabaseAdmin().from("crisdal_finance_vouchers")
      .select("id,issuer_ruc,series,number,issued_on,currency,total_minor,customer,document_type,document_number,description,status,items,igv_minor,discount_minor")
      .eq("id",query.data.id).neq("status","external_void").maybeSingle();
    if (error) return fail("No se pudo consultar el documento.",503);
    if (!data) return fail("Comprobante vigente no encontrado.",404);
    const svg = await readFile(path.join(process.cwd(),"public","brand","crisdal-symbol.svg"));
    const symbol = await sharp(svg).resize(100).png().toBuffer();
    const bytes = await renderCommercialSummary(data as FinanceVoucher,symbol);
    return new Response(Buffer.from(bytes),{headers:{
      ...headers,"Content-Type":"application/pdf",
      "Content-Disposition":(query.data.preview?"inline":"attachment")+'; filename="crisdal-resumen-comercial.pdf"',
    }});
  } catch (error) {
    if (error instanceof Error && /cannot encode/.test(error.message)) {
      return fail("El resumen no admite algunos caracteres del original. Utiliza el documento oficial.",422);
    }
    return fail("No se pudo preparar el resumen comercial.",503);
  }
}
