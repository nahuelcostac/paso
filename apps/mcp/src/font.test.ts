import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { openSync, type Font } from 'fontkit';
import { describe, expect, it } from 'vitest';
import { excalifontFallbackUnicodeRange, hasExcalifontFallbackGlyph, LIBERATION_SANS_FILE } from '@paso/shared';
import { fontDirectory, measureText } from './font.js';

const openFont = (file: string) => openSync(join(fontDirectory, file)) as Font;
const liberation = openFont(LIBERATION_SANS_FILE);
const excalifont = readdirSync(join(fontDirectory, 'Excalifont')).filter((file) => file.endsWith('.woff2'))
  .map((file) => openFont(join('Excalifont', file)));
const size = 32;
const width = (text: string, font: Font) => font.layout(text).positions
  .reduce((sum, position) => sum + position.xAdvance, 0) * size / font.unitsPerEm;

describe('Excalifont fallback', () => {
  it('registers exactly the covered characters within the selected ranges', () => {
    const blocks = [
      [0xb0, 0xb3], [0xb7, 0xb9], [0xd7, 0xd7], [0xf7, 0xf7],
      [0x370, 0x3ff], [0x1d2c, 0x1d6a], [0x1d9b, 0x1dbf], [0x1f00, 0x1fff],
      [0x2000, 0x206f], [0x2070, 0x209f], [0x2100, 0x214f], [0x2190, 0x2193], [0x2200, 0x22ff],
    ];
    const expected = liberation.characterSet.filter((code) => blocks.some(([first, last]) => code >= first && code <= last)
      && !/[\p{C}\p{Z}]/u.test(String.fromCodePoint(code))
      && !excalifont.some((font) => font.hasGlyphForCodePoint(code))).sort((a, b) => a - b);
    const registered = excalifontFallbackUnicodeRange.split(',').flatMap((range) => {
      const [first, last = first] = range.slice(2).split('-').map((hex) => parseInt(hex, 16));
      return Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
    });
    expect(registered).toEqual(expected);
    expect(registered.every(hasExcalifontFallbackGlyph)).toBe(true);
  });

  it.each([
    ['ΔW = (α/r)·BA', ['Δ', 'W = (', 'α', '/r)·BA']],
    ['s ≈ 0.0157', ['s ', '≈', ' 0.0157']],
    ['x² + y²', ['x', '²', ' + y', '²']],
  ] as const)('measures %s with the matching font per run', (text, runs) => {
    const expected = runs.reduce((sum, run) => {
      const font = excalifont.find((candidate) => [...run].every((character) => candidate.hasGlyphForCodePoint(character.codePointAt(0)!))) ?? liberation;
      return sum + width(run, font);
    }, 0);
    expect(measureText(text, size)).toEqual({ text, width: expect.closeTo(expected), height: 40 });
  });

  it.each([...'ατΣ·±×'])('keeps %s in Excalifont', (glyph) => {
    const font = excalifont.find((candidate) => candidate.hasGlyphForCodePoint(glyph.codePointAt(0)!))!;
    expect(measureText(glyph, size).width).toBeCloseTo(width(glyph, font));
    expect(measureText(glyph, size).width).not.toBeCloseTo(width(glyph, liberation));
  });

  it.each([['x ∈ A', '2208'], ['ℝ', '211D'], ['∥', '2225'], ['ᵢ', '1D62'], ['₀', '2080']])(
    'rejects %s with the unsupported code point', (text, code) => {
      expect(() => measureText(text, size)).toThrow(new RegExp(`UNSUPPORTED_TEXT.*U\\+${code}`));
    },
  );
});
