import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import workerSrc from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import type { Route } from "#probe";

GlobalWorkerOptions.workerSrc = workerSrc;

function buildPdf(): Uint8Array {
  const stream =
    "0 0 1 rg 20 20 100 60 re f BT /F1 18 Tf 20 120 Td (Hello PDF) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let body = "%PDF-1.4\n";
  const offsets: Array<number> = [];
  for (const [index, object] of objects.entries()) {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets)
    body += `${String(offset).padStart(10, "0")} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

const route: Route = async (root, probe) => {
  const task = getDocument({ data: buildPdf() });
  const document_ = await task.promise;
  probe.equal("pages", document_.numPages, 1);
  const page = await document_.getPage(1);
  const content = await page.getTextContent();
  probe.equal(
    "text",
    content.items.map((item) => ("str" in item ? item.str : "")).join(""),
    "Hello PDF",
  );
  const viewport = page.getViewport({ scale: 1 });
  probe.equal("viewport", [viewport.width, viewport.height], [200, 200]);
  const canvas = document.createElement("canvas");
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  root.append(canvas);
  await page.render({ canvas, viewport }).promise;
  probe.color("blue rectangle", canvas, 70, 150, [0, 0, 255]);
  probe.color("white page", canvas, 180, 20, [255, 255, 255]);
  await task.destroy();
};

export default route;
