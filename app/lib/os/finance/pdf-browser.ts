import {parseSunatPdfText} from "./document-import";

export const MAX_VOUCHER_BYTES = 4 * 1024 * 1024;
const MAX_PAGES = 4;
const MAX_TEXT = 45000;
type TextRow = { y: number; parts: { x: number; value: string }[] };

export async function readSunatPdf(file: File) {
  if (file.type !== "application/pdf" || !file.size || file.size > MAX_VOUCHER_BYTES) {
    throw new Error("Selecciona un PDF de hasta 4 MB.");
  }
  const data = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(data.subarray(0, 5)) !== "%PDF-") throw new Error("El archivo no tiene una firma PDF válida.");
  const pdf = await import("pdfjs-dist");
  pdf.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const job = pdf.getDocument({
    data, stopAtErrors: true, enableXfa: false,
    disableFontFace: true, useSystemFonts: false, useWasm: false, useWorkerFetch: false,
  });
  job.onPassword = () => { void job.destroy().catch(() => {}); };
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error("La lectura tardó demasiado. Usa el registro manual.")), 12000);
    });
    const read = async () => {
      const document = await job.promise;
      if (document.numPages > MAX_PAGES) throw new Error("El PDF supera el límite de cuatro páginas.");
      let result = "";
      for (let i = 1; i <= document.numPages; i++) {
        const page = await document.getPage(i);
        const content = await page.getTextContent();
        const rows: TextRow[] = [];
        for (const item of content.items) {
          if (!("str" in item) || !item.str.trim()) continue;
          const [x, y] = item.transform.slice(4);
          if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
          const previous = rows.at(-1);
          const row: TextRow = previous && Math.abs(previous.y - y) < 2 ? previous : { y, parts: [] };
          if (row !== previous) rows.push(row);
          row.parts.push({ x, value: item.str });
        }
        result += rows.map(r => r.parts.sort((a, b) => a.x - b.x).map(part => part.value).join(" ")).join("\n") + "\n";
        if (result.length > MAX_TEXT) throw new Error("El documento supera el límite de lectura.");
      }
      return parseSunatPdfText(result);
    };
    return await Promise.race([read(), deadline]);
  } finally {
    clearTimeout(timeout);
    await job.destroy().catch(() => {});
  }
}
