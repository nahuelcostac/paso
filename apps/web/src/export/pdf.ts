import { zlibSync } from 'fflate';

/** One page: an opaque RGB picture that fills it, as `compressRgb` makes it, so a long scene is never held uncompressed. */
export type PdfPage = { width: number; height: number; picture: Uint8Array; title: string };

/** A 16:10 page, the size of the PowerPoint export's slides: 10 × 6.25 inches, in points. */
export const PDF_PAGE = { width: 720, height: 450 };

const encoder = new TextEncoder();

/** A PDF text string that keeps any language: UTF-16BE with its byte order mark, in hex. */
export function pdfText(text: string) {
  let hex = 'FEFF';
  for (let index = 0; index < text.length; index++) hex += text.charCodeAt(index).toString(16).padStart(4, '0').toUpperCase();
  return `<${hex}>`;
}

const pdfDate = (date: Date) => {
  const two = (value: number) => String(value).padStart(2, '0');
  return `(D:${date.getUTCFullYear()}${two(date.getUTCMonth() + 1)}${two(date.getUTCDate())}${two(date.getUTCHours())}${two(date.getUTCMinutes())}${two(date.getUTCSeconds())}Z)`;
};

/** The RGB channels of a canvas's RGBA pixels. The pictures are opaque: the paper is painted under the drawing. */
export function rgbOf(rgba: Uint8ClampedArray | Uint8Array) {
  const rgb = new Uint8Array((rgba.length / 4) * 3);
  for (let from = 0, to = 0; from < rgba.length; from += 4, to += 3) { rgb[to] = rgba[from]; rgb[to + 1] = rgba[from + 1]; rgb[to + 2] = rgba[from + 2]; }
  return rgb;
}

/**
 * Compresses the picture as PNG's “Up” filter does, row by row, which PDF reads with `/Predictor 12`. Drawings are
 * mostly flat colour, so this is lossless and still small.
 */
export function compressRgb(rgb: Uint8Array, width: number, height: number) {
  const row = width * 3;
  if (rgb.length !== row * height) throw new RangeError('The picture does not match its size.');
  const filtered = new Uint8Array((row + 1) * height);
  for (let y = 0; y < height; y++) {
    const out = y * (row + 1);
    filtered[out] = 2;
    const at = y * row;
    if (y === 0) filtered.set(rgb.subarray(at, at + row), out + 1);
    else for (let x = 0; x < row; x++) filtered[out + 1 + x] = (rgb[at + x] - rgb[at - row + x]) & 0xff;
  }
  return zlibSync(filtered, { level: 6 });
}

/**
 * A PDF 1.7 with one page per picture, each filling its page, and an outline with the pages' titles. Pictures are
 * stored losslessly. It needs no fonts: every page is a picture.
 */
export function buildPdf({ title, pages, created = new Date() }: { title: string; pages: PdfPage[]; created?: Date }): Uint8Array {
  if (pages.length === 0) throw new RangeError('A PDF needs at least one page.');
  const chunks: Uint8Array[] = [];
  let length = 0;
  const offsets: number[] = [];
  const write = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, body: string, stream?: Uint8Array) => {
    offsets[id] = length;
    write(`${id} 0 obj\n${body}\n`);
    if (stream) { write('stream\n'); write(stream); write('\nendstream\n'); }
    write('endobj\n');
  };

  // 1 catalog, 2 page tree, 3 information, 4 outline; then per page: page, contents, picture, outline item.
  const pageId = (index: number) => 5 + index * 4;
  const count = pages.length;
  write('%PDF-1.7\n');
  // A comment of high bytes, so tools treat the file as binary. Written as bytes: UTF-8 would change them.
  write(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object(1, `<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R /PageMode /UseOutlines /ViewerPreferences << /DisplayDocTitle true >> >>`);
  object(2, `<< /Type /Pages /Count ${count} /Kids [${pages.map((_, index) => `${pageId(index)} 0 R`).join(' ')}] >>`);
  object(3, `<< /Title ${pdfText(title)} /Producer (Paso) /CreationDate ${pdfDate(created)} >>`);
  object(4, `<< /Type /Outlines /First ${pageId(0) + 3} 0 R /Last ${pageId(count - 1) + 3} 0 R /Count ${count} >>`);
  pages.forEach((page, index) => {
    const id = pageId(index);
    const { width, height } = PDF_PAGE;
    const content = encoder.encode(`q ${width} 0 0 ${height} 0 0 cm /Step Do Q`);
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Step ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`);
    object(id + 1, `<< /Length ${content.length} >>`, content);
    const { picture } = page;
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 12 /Colors 3 /BitsPerComponent 8 /Columns ${page.width} >> /Length ${picture.length} >>`, picture);
    const links = [index > 0 ? `/Prev ${pageId(index - 1) + 3} 0 R` : '', index < count - 1 ? `/Next ${pageId(index + 1) + 3} 0 R` : ''].filter(Boolean).join(' ');
    object(id + 3, `<< /Title ${pdfText(page.title)} /Parent 4 0 R ${links} /Dest [${id} 0 R /Fit] >>`);
  });

  const size = pageId(count);
  const xref = length;
  let table = `xref\n0 ${size}\n0000000000 65535 f \n`;
  for (let id = 1; id < size; id++) table += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  write(`${table}trailer\n<< /Size ${size} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}
