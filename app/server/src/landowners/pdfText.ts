// The text of a PDF, line by line, with pdfjs-dist (Mozilla PDF.js) on the server: items on the same line (same
// baseline within half a point) are joined left to right, lines top to bottom, pages in order. Nothing is rendered,
// no fonts are fetched, nothing leaves this computer. Image-only (scanned) PDFs give empty text.
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

interface TextItem {
  str: string;
  transform: number[];
  width: number;
  hasEOL?: boolean;
}

export const MAX_PDF_PAGES = 30;

export async function pdfText(data: Uint8Array): Promise<{ pages: number; text: string }> {
  const task = getDocument({ data: new Uint8Array(data), useSystemFonts: false, disableFontFace: true, verbosity: 0 });
  const doc = await task.promise;
  try {
    const out: string[] = [];
    const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
    for (let n = 1; n <= pages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const lines: { y: number; parts: { x: number; s: string; w: number }[] }[] = [];
      for (const raw of content.items as unknown as TextItem[]) {
        if (typeof raw.str !== 'string' || !raw.transform) continue;
        const x = raw.transform[4]!;
        const y = raw.transform[5]!;
        let line = lines.find((l) => Math.abs(l.y - y) <= 0.5);
        if (!line) lines.push((line = { y, parts: [] }));
        line.parts.push({ x, s: raw.str, w: raw.width });
      }
      lines.sort((a, b) => b.y - a.y);
      for (const l of lines) {
        l.parts.sort((a, b) => a.x - b.x);
        let text = '';
        let end = -Infinity;
        for (const p of l.parts) {
          if (text && p.x - end > 1 && !text.endsWith(' ') && !p.s.startsWith(' ')) text += ' ';
          text += p.s;
          end = p.x + p.w;
        }
        out.push(text.replace(/\s+$/, ''));
      }
      page.cleanup();
    }
    return { pages: doc.numPages, text: out.join('\n') };
  } finally {
    await task.destroy();
  }
}
