import { describe, expect, it } from 'vitest';
import { renderFormula } from './formula.js';

describe('LaTeX rendering', () => {
  it.each([String.raw`\hat{x} = s(q - z_0)`, String.raw`\frac{a}{b}`, String.raw`\sum_{i=1}^{n} x_i`])('renders %s with standalone SVG paths', (latex) => {
    const result = renderFormula(` ${latex} `);
    const svg = Buffer.from(result.svgBase64, 'base64').toString('utf8');
    expect(result.latex).toBe(latex);
    expect(result.width).toBeGreaterThan(0);
    expect(result.height).toBeGreaterThan(0);
    expect(svg).toMatch(/^<svg\b[^>]*\bwidth="[\d.]+"[^>]*\bheight="[\d.]+"/);
    expect(svg).toContain('<path');
    expect(svg).not.toMatch(/<(?:text|image|use|style)\b|\bhref=/i);
    expect(renderFormula(latex)).toEqual(result);
  });

  it.each(['   ', String.raw`\frac{a}{`, String.raw`\require{html} x`, String.raw`\href{https://example.com}{x}`, String.raw`\text{🧪}`])('rejects unusable input %s', (latex) => {
    expect(() => renderFormula(latex)).toThrow(expect.objectContaining({ code: 'INVALID_LATEX' }));
  });
});
