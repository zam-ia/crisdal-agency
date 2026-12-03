// Generates synthetic SUNAT-like PDF fixtures. Nothing here is a fiscal document.
import {execFileSync} from "node:child_process";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {PDFDocument,StandardFonts} from "pdf-lib";
import sharp from "sharp";

const pathFor = name => join(import.meta.dirname,name+".pdf");
async function digital(name,withIgv) {
  const pdf=await PDFDocument.create();
  const page=pdf.addPage([595,842]);
  const font=await pdf.embedFont(StandardFonts.Helvetica);
  const text=(value,x,y)=>page.drawText(value,{x,y,font,size:9});
  // The stream order differs from the visual order. The reader must rebuild the grid.
  text("BOLETA DE VENTA",382,786);
  text("ELECTRÓNICA",382,771);
  text("EB01-0051",430,750);
  text("CRISDAL · ENSAYO SINTÉTICO",40,786);
  text("RUC:",40,770);
  text("10000000001",114,770);
  text("Fecha de emisión:",40,728);
  text("12/04/2025",155,728);
  text("Señor (es):",40,712);
  text("Receptor Sintético",155,712);
  text("00000001",155,696);
  text("DNI:",40,696);
  text("SOLES",155,680);
  text("Moneda:",40,680);
  text("Cantidad",40,645);
  text("Unidad",88,645);
  text("Descripción",148,645);
  text("Valor Unitario",365,645);
  text("Descuento",442,645);
  text("Importe de Venta",501,645);
  text("500.00",520,626);
  text("25.00",450,626);
  text("525.00",379,626);
  text("UNIDAD",88,626);
  text("Cobertura audiovisual de ensayo",148,626);
  text("1.00",46,626);
  text("y edición de clips sintéticos",148,611);
  // Deliberately place these before the first total to exercise the fiscal boundary.
  text("Otros cargos:",350,581);
  text("S/ 0.00",506,581);
  text("Otros tributos:",350,566);
  text("S/ 0.00",506,566);
  text("Op. Gravada:",350,551);
  text("S/ 500.00",506,551);
  text("Op. Exonerada: S/ 0.00",350,536);
  text("Total descuento: S/ 25.00",350,521);
  if(withIgv)text("IGV: S/ 0.00",350,506);
  text("Importe Total: S/ 500.00",350,491);
  text("Total: S/ 500.00",350,476);
  text("Documento sintético que no tiene valor fiscal.",40,415);
  await writeFile(pathFor(name),await pdf.save());
}

async function main(){
  await digital("digital",true);
  await digital("sin-igv",false);
  const raster=await sharp(Buffer.from('<svg width="400" height="180" xmlns="http://www.w3.org/2000/svg"><rect width="400" height="180" fill="white"/><text x="20" y="50" font-size="20">IMAGEN DE ENSAYO</text><rect x="20" y="80" width="260" height="3"/><rect x="20" y="100" width="180" height="3"/></svg>')).png().toBuffer();
  const scanned=await PDFDocument.create();
  const image=await scanned.embedPng(raster);
  scanned.addPage().drawImage(image,{x:40,y:400,width:400,height:180});
  await writeFile(pathFor("escaneado"),await scanned.save());
  const excessive=await PDFDocument.create();
  for(let index=0;index<5;index++)excessive.addPage();
  await writeFile(pathFor("cinco-paginas"),await excessive.save());
  await writeFile(pathFor("corrupto"),Buffer.from("%PDF-1.7\nSYNTHETIC INVALID CONTENT\n%%EOF","ascii"));
  execFileSync(process.env.FINANCE_QPDF||"qpdf",["--encrypt","qa-fixture","qa-owner-fixture","256","--",pathFor("digital"),pathFor("cifrado")],{stdio:"inherit"});
}
main().catch(error=>{console.error(error);process.exitCode=1;});
