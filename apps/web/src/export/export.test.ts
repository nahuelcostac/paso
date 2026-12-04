// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync, unzlibSync } from 'fflate';
import { PREVIOUS_CAMERA, type StepCamera } from '@paso/shared';
import { unionBounds, type Bounds } from '../editor/thumbnail-bounds';
import { cameraZoom, presentationAnchor, presentationFrame } from '../present/framing';
import { buildPdf, compressRgb, PDF_PAGE, pdfText, rgbOf } from './pdf';
import { buildPptx, PPTX_SLIDE, xmlText } from './pptx';
import { darkFilter, exportFileName, frameSvg, paperColor, parseColor, SLIDE_VIEW, slideRegion, stepNotes } from './slides';

const png = (seed: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, seed, seed + 1, seed + 2]);
const parseXml = (text: string) => {
  const document = new DOMParser().parseFromString(text, 'application/xml');
  expect(document.getElementsByTagName('parsererror')[0]?.textContent ?? '').toBe('');
  return document;
};

describe('the PowerPoint file', () => {
  const slides = [
    { png: png(1), notes: 'Light & <shadow>' },
    { png: png(2), notes: 'Fotosíntesis 🌱\n\nLa clorofila absorbe luz.\nSegunda línea' },
    { png: png(3), notes: 'Step 3' },
  ];
  const file = buildPptx({ title: 'Escena “uno” & dos', slides, created: new Date('2026-12-04T10:00:00Z') });
  const parts = unzipSync(file);
  const xml = (path: string) => parseXml(strFromU8(parts[path]));

  it('is a zip that starts with its content types, as Office writes it', () => {
    expect([...file.slice(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(strFromU8(file.slice(30, 30 + '[Content_Types].xml'.length))).toBe('[Content_Types].xml');
  });

  it('has well-formed XML, a content type for every part and a part for every relationship', () => {
    const types = xml('[Content_Types].xml');
    const overrides = new Set([...types.getElementsByTagName('Override')].map((node) => node.getAttribute('PartName')));
    const defaults = new Set([...types.getElementsByTagName('Default')].map((node) => node.getAttribute('Extension')));
    for (const path of Object.keys(parts)) {
      const extension = path.split('.').pop()!;
      if (path.endsWith('.xml') || path.endsWith('.rels')) xml(path);
      expect(overrides.has(`/${path}`) || defaults.has(extension), path).toBe(true);
      if (path.endsWith('.xml') && path !== '[Content_Types].xml') expect(overrides.has(`/${path}`), path).toBe(true);
    }
    for (const part of overrides) expect(parts[part!.slice(1)], part!).toBeDefined();
    for (const path of Object.keys(parts).filter((name) => name.endsWith('.rels'))) {
      const base = path.replace(/_rels\/[^/]*\.rels$/, '');
      for (const relationship of xml(path).getElementsByTagName('Relationship')) {
        const target = new URL(relationship.getAttribute('Target')!, `http://x/${base}`).pathname.slice(1);
        expect(parts[target], `${path} → ${target}`).toBeDefined();
      }
      const ids = [...xml(path).getElementsByTagName('Relationship')].map((node) => node.getAttribute('Id'));
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('has one 16:10 slide per picture, in order, each picture filling its slide', () => {
    const presentation = xml('ppt/presentation.xml');
    const size = presentation.getElementsByTagName('p:sldSz')[0];
    expect(Number(size.getAttribute('cx')) / Number(size.getAttribute('cy'))).toBe(16 / 10);
    expect(size.getAttribute('type')).toBe('screen16x10');
    const ids = [...presentation.getElementsByTagName('p:sldId')];
    expect(ids).toHaveLength(3);
    const rels = xml('ppt/_rels/presentation.xml.rels');
    const target = (id: string) => [...rels.getElementsByTagName('Relationship')].find((node) => node.getAttribute('Id') === id)!.getAttribute('Target');
    expect(ids.map((node) => target(node.getAttribute('r:id')!))).toEqual(['slides/slide1.xml', 'slides/slide2.xml', 'slides/slide3.xml']);
    slides.forEach((slide, index) => {
      const n = index + 1;
      const extent = xml(`ppt/slides/slide${n}.xml`).getElementsByTagName('p:pic')[0].getElementsByTagName('a:ext')[0];
      expect([extent.getAttribute('cx'), extent.getAttribute('cy')]).toEqual([String(PPTX_SLIDE.cx), String(PPTX_SLIDE.cy)]);
      expect(parts[`ppt/media/step${n}.png`]).toEqual(slide.png);
    });
  });

  it('puts each step’s notes in its speaker notes, one paragraph per line, in any language', () => {
    const paragraphs = (n: number) => [...xml(`ppt/notesSlides/notesSlide${n}.xml`).getElementsByTagName('a:p')].map((node) => node.textContent);
    expect(paragraphs(1)).toEqual(['Light & <shadow>']);
    expect(paragraphs(2)).toEqual(['Fotosíntesis 🌱', '', 'La clorofila absorbe luz.', 'Segunda línea']);
    expect(paragraphs(3)).toEqual(['Step 3']);
    const rels = strFromU8(parts['ppt/slides/_rels/slide2.xml.rels']);
    expect(rels).toContain('notesSlides/notesSlide2.xml');
    expect(strFromU8(parts['ppt/notesSlides/_rels/notesSlide2.xml.rels'])).toContain('slides/slide2.xml');
  });

  it('carries the scene’s name as its title', () => {
    expect(xml('docProps/core.xml').getElementsByTagName('dc:title')[0].textContent).toBe('Escena “uno” & dos');
    expect(xmlText('a\u0001b\u000bc & d')).toBe('abc &amp; d');
  });

  it('needs at least one slide', () => {
    expect(() => buildPptx({ title: 'x', slides: [] })).toThrow(RangeError);
  });
});

/** Reads back what a PDF reader needs: the cross-reference table, the pages and their pictures. */
function readPdf(file: Uint8Array) {
  const text = new TextDecoder('latin1').decode(file);
  const startxref = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(text)![1]);
  expect(text.slice(startxref, startxref + 4)).toBe('xref');
  const [, first, count] = /^xref\n(\d+) (\d+)\n/.exec(text.slice(startxref))!;
  const rows = text.slice(startxref).split('\n').slice(2, 2 + Number(count));
  const objects = new Map<number, string>();
  rows.forEach((row, id) => {
    expect(row).toHaveLength(19);
    if (id === Number(first)) return;
    const offset = Number(row.slice(0, 10));
    expect(text.slice(offset).startsWith(`${id} 0 obj\n`), `object ${id}`).toBe(true);
    objects.set(id, text.slice(offset, text.indexOf('endobj', offset)));
  });
  const stream = (id: number) => {
    const body = objects.get(id)!;
    const length = Number(/\/Length (\d+)/.exec(body)![1]);
    const start = file.indexOf(0x0a, (text.indexOf(`${id} 0 obj\n`) + body.indexOf('stream\n') + 'stream'.length)) + 1;
    return file.slice(start, start + length);
  };
  return { text, objects, stream };
}

const decodePdfText = (hex: string) => {
  const bytes = hex.match(/../g)!.map((pair) => parseInt(pair, 16));
  let out = '';
  for (let index = 2; index < bytes.length; index += 2) out += String.fromCharCode((bytes[index] << 8) | bytes[index + 1]);
  return out;
};

describe('the PDF file', () => {
  const width = 4, height = 3;
  const picture = (seed: number) => Uint8Array.from({ length: width * height * 3 }, (_, index) => (index * 37 + seed) & 0xff);
  const pictures = [picture(1), picture(90), picture(200)];
  const titles = ['Fotosíntesis', 'Step 2', 'Ecuación (x²) \\ fin'];
  const file = buildPdf({ title: 'Mi escena', pages: pictures.map((rgb, index) => ({ width, height, picture: compressRgb(rgb, width, height), title: titles[index] })), created: new Date('2026-12-04T10:00:00Z') });
  const pdf = readPdf(file);

  it('is a PDF with a cross-reference table that points at every object', () => {
    expect(pdf.text.startsWith('%PDF-1.7\n%')).toBe(true);
    expect(pdf.objects.size).toBeGreaterThan(4 + 3 * 3);
  });

  it('has one 16:10 page per picture, in order', () => {
    const tree = pdf.objects.get(2)!;
    expect(tree).toContain('/Count 3');
    const kids = [...tree.matchAll(/(\d+) 0 R/g)].map((match) => Number(match[1]));
    expect(kids).toHaveLength(3);
    for (const id of kids) {
      expect(pdf.objects.get(id)).toContain(`/MediaBox [0 0 ${PDF_PAGE.width} ${PDF_PAGE.height}]`);
      expect(PDF_PAGE.width / PDF_PAGE.height).toBe(16 / 10);
    }
    // Each page draws its own picture across the whole page, losslessly.
    kids.forEach((id, index) => {
      const content = new TextDecoder().decode(pdf.stream(id + 1));
      expect(content).toBe(`q ${PDF_PAGE.width} 0 0 ${PDF_PAGE.height} 0 0 cm /Step Do Q`);
      const image = pdf.objects.get(id + 2)!;
      expect(image).toContain(`/Width ${width} /Height ${height} /ColorSpace /DeviceRGB`);
      const rows = unzlibSync(pdf.stream(id + 2));
      const decoded = new Uint8Array(width * height * 3);
      for (let y = 0; y < height; y++) {
        expect(rows[y * (width * 3 + 1)]).toBe(2);
        for (let x = 0; x < width * 3; x++) {
          const above = y === 0 ? 0 : decoded[(y - 1) * width * 3 + x];
          decoded[y * width * 3 + x] = (rows[y * (width * 3 + 1) + 1 + x] + above) & 0xff;
        }
      }
      expect(decoded).toEqual(pictures[index]);
    });
  });

  it('carries the scene’s name and the steps’ names, in any language', () => {
    expect(decodePdfText(/\/Title <([0-9A-F]+)>/.exec(pdf.objects.get(3)!)![1])).toBe('Mi escena');
    const outline = [...pdf.objects.values()].filter((body) => body.includes('/Parent 4 0 R')).map((body) => decodePdfText(/\/Title <([0-9A-F]+)>/.exec(body)![1]));
    expect(outline).toEqual(titles);
    expect(pdfText('é')).toBe('<FEFF00E9>');
    expect(decodePdfText(pdfText('🌱 x').slice(1, -1))).toBe('🌱 x');
  });

  it('keeps the RGB channels of a canvas, and refuses a picture of the wrong size', () => {
    expect([...rgbOf(new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]))]).toEqual([1, 2, 3, 4, 5, 6]);
    expect(() => compressRgb(new Uint8Array(5), 2, 1)).toThrow(RangeError);
    expect(() => buildPdf({ title: 'x', pages: [] })).toThrow(RangeError);
  });
});

describe('the slides’ framing', () => {
  const steps: Bounds[] = [[0, 0, 400, 300], [600, 100, 1400, 700], [200, 500, 500, 900]];
  const content = unionBounds(steps);
  const step = (camera?: StepCamera | typeof PREVIOUS_CAMERA) => ({ document: camera ? { camera } : {} });
  const viewport = SLIDE_VIEW;

  it('shows what Present shows on a 16:10 screen: the scene’s one framing, the same on every step', () => {
    const deck = { content, steps: [step(), step(), step()] };
    const regions = [0, 1, 2].map((index) => slideRegion(deck, index));
    expect(regions[1]).toEqual(regions[0]);
    expect(regions[2]).toEqual(regions[0]);
    const frame = presentationFrame(content, viewport);
    // The slide's corners are the screen's corners.
    expect(regions[0].x * frame.scale + frame.offsetX).toBeCloseTo(0);
    expect((regions[0].x + regions[0].width) * frame.scale + frame.offsetX).toBeCloseTo(viewport.width);
    expect(regions[0].y * frame.scale + frame.offsetY).toBeCloseTo(0);
    expect(regions[0].width / regions[0].height).toBeCloseTo(16 / 10);
    // The content sits inside, centred.
    expect(regions[0].x).toBeLessThan(content[0]);
    expect(regions[0].x + regions[0].width).toBeGreaterThan(content[2]);
    expect(regions[0].x + regions[0].width / 2).toBeCloseTo((content[0] + content[2]) / 2);
    expect(regions[0].y + regions[0].height / 2).toBeCloseTo((content[1] + content[3]) / 2);
  });

  it('zooms to a step’s camera as Present does, and a step that keeps the previous camera shows the same', () => {
    const camera = { x: 600, y: 100, width: 400, height: 250 };
    const deck = { content, steps: [step(), step(camera), step(PREVIOUS_CAMERA)] };
    const region = slideRegion(deck, 1);
    const frame = presentationFrame(content, viewport);
    const zoom = cameraZoom(camera, frame, viewport);
    // The screen's corners, back through Present's zoom and framing.
    expect(region.x).toBeCloseTo((-zoom.x / zoom.scale - frame.offsetX) / frame.scale);
    expect(region.width).toBeCloseTo(viewport.width / (frame.scale * zoom.scale));
    expect(region.x).toBeLessThanOrEqual(camera.x);
    expect(region.x + region.width).toBeGreaterThanOrEqual(camera.x + camera.width);
    expect(slideRegion(deck, 2)).toEqual(region);
    expect(slideRegion(deck, 0)).toEqual(slideRegion({ content, steps: [step()] }, 0));
  });

  it('frames a blank scene as Present does', () => {
    const region = slideRegion({ content: null, steps: [step()] }, 0);
    expect(region.x + region.width / 2).toBeCloseTo(500);
    expect(region.y + region.height / 2).toBeCloseTo(312.5);
  });

  it('points the step’s drawing at the slide’s region, at the slide’s size in pixels', () => {
    const anchor = presentationAnchor(content);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', `0 0 ${anchor[2] - anchor[0]} ${anchor[3] - anchor[1]}`);
    frameSvg(svg, anchor, { x: anchor[0] + 10, y: anchor[1] + 20, width: 160, height: 100 }, { width: 3200, height: 2000 });
    expect(svg.getAttribute('viewBox')).toBe('10 20 160 100');
    expect(svg.getAttribute('width')).toBe('3200');
    expect(svg.getAttribute('height')).toBe('2000');
    // An SVG exported at another scale keeps the same mapping.
    svg.setAttribute('viewBox', `0 0 ${(anchor[2] - anchor[0]) * 2} ${(anchor[3] - anchor[1]) * 2}`);
    frameSvg(svg, anchor, { x: anchor[0] + 10, y: anchor[1] + 20, width: 160, height: 100 }, { width: 3200, height: 2000 });
    expect(svg.getAttribute('viewBox')).toBe('20 40 320 200');
  });
});

describe('the slides’ paper', () => {
  it('is the step’s canvas colour, through the dark theme’s filter in the dark theme', () => {
    expect(paperColor('#ffffff', 'light')).toBe('#ffffff');
    // invert(93%) of white is 7% grey, which hue-rotate leaves alone.
    expect(paperColor('#ffffff', 'dark')).toBe('#121212');
    expect(paperColor('#fff', 'dark')).toBe('#121212');
    expect(paperColor('transparent', 'light')).toBe('#ffffff');
    expect(paperColor('rgba(0, 0, 0, 0.5)', 'light')).toBe('#808080');
    // A colour keeps its hue through the filter, as in Present: light yellow stays a (dark) yellow.
    const [r, g, b] = darkFilter([255, 249, 219]);
    expect(r).toBeGreaterThan(b);
    expect(g).toBeGreaterThan(b);
    expect(paperColor('lightblue', 'light', () => '#add8e6')).toBe('#add8e6');
    expect(paperColor('nonsense', 'light')).toBe('#ffffff');
    expect(parseColor('#11223344')).toEqual([0x11, 0x22, 0x33, 0x44 / 255]);
  });
});

describe('the export’s words', () => {
  it('puts the step’s name in its notes, then its own notes', () => {
    expect(stepNotes({ title: 'Light' }, 0)).toBe('Light');
    expect(stepNotes({ title: '  ' }, 2)).toBe('Step 3');
    expect(stepNotes({}, 0)).toBe('Step 1');
    expect(stepNotes({ title: 'Light', speakerNotes: 'Say hi.\nThen go on.' }, 0)).toBe('Light\n\nSay hi.\nThen go on.');
  });

  it('names the file after the scene', () => {
    expect(exportFileName('Fotosíntesis', 'pptx')).toBe('Fotosíntesis.pptx');
    expect(exportFileName('Tema 1: luz/sombra?', 'pdf')).toBe('Tema 1- luz-sombra-.pdf');
    expect(exportFileName('  ...  ', 'pdf')).toBe('Scene.pdf');
    expect(exportFileName('CON', 'pdf')).toBe('Scene.pdf');
    expect(exportFileName('a'.repeat(300), 'pdf')).toHaveLength(124);
  });
});
