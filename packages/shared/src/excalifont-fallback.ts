export const LIBERATION_SANS_FILE = 'Liberation/LiberationSans-Regular.woff2';

// Liberation Sans cmap minus all Excalifont cmaps in Excalidraw 0.18.1,
// limited to selected Latin-1 math, Greek, punctuation, superscripts,
// subscripts, letterlike symbols, the original four arrows and math operators.
// The MCP font test checks this table against the bundled files.
const ranges = [
  'b2-b3', 'b9', '394', '3a9', '2010-2012', '2015', '2017', '201b',
  '2021', '2032-2033', '203c', '203e', '2044', '207f', '2105', '2126',
  '2190-2193', '2202', '2206', '220f', '2215', '2219-221a', '221e-221f',
  '2229', '222b', '2248', '2260-2261', '2264-2265',
];

export const excalifontFallbackUnicodeRange = ranges.map((range) => `U+${range}`).join(',');

const fallbackCodePoints = new Set(ranges.flatMap((range) => {
  const [first, last = first] = range.split('-').map((hex) => Number.parseInt(hex, 16));
  return Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
}));

export const hasExcalifontFallbackGlyph = (codePoint: number) => fallbackCodePoints.has(codePoint);
