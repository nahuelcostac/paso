import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js';
import { FORMULA_MIME_TYPE, formulaSourceSchema, readFormula, type RenderedFormula, type Step } from '@paso/shared';
import { ApiError } from './errors.js';

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);

export function renderFormula(input: unknown): RenderedFormula {
  const source = formulaSourceSchema.safeParse(input);
  if (!source.success) throw new ApiError(400, 'INVALID_LATEX', 'Enter 1 to 4,000 characters of LaTeX.');
  const latex = source.data;
  // Use only bundled packages that produce math. For example, \require and \href
  // are unavailable. A fresh input jax keeps macros and labels local to this formula.
  const document = mathjax.document('', {
    InputJax: new TeX({
      packages: ['base', 'ams'],
      formatError: (_jax: unknown, error: unknown) => { throw error; },
      maxMacros: 1000,
    }),
    OutputJax: new SVG({ fontCache: 'none' }),
  });
  let container;
  try { container = document.convert(latex, { display: true }); }
  catch (error) {
    const message = (error as { message?: unknown })?.message;
    throw new ApiError(422, 'INVALID_LATEX', typeof message === 'string' ? message.slice(0, 250) : 'Could not render this LaTeX.');
  }
  const [svg] = adaptor.tags(container, 'svg');
  if (!svg) throw new ApiError(422, 'INVALID_LATEX', 'Could not render this LaTeX.');
  const [, , width, height] = (adaptor.getAttribute(svg, 'viewBox') ?? '').split(/\s+/).map(Number);
  // MathJax uses SVG text for glyphs absent from its font. Standalone images
  // must look the same everywhere, including in an offline export.
  const markup = adaptor.innerHTML(svg);
  if (/<text\b/.test(markup)) throw new ApiError(422, 'INVALID_LATEX', 'This formula uses a character outside the bundled math font.');
  if (!/<(?:path|rect)\b/.test(markup) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new ApiError(422, 'INVALID_LATEX', 'Enter a formula with visible math.');
  }
  if (width > 200_000 || height > 200_000 || markup.length > 512_000) {
    throw new ApiError(422, 'INVALID_LATEX', 'This formula is too large to render.');
  }
  // Use pixel dimensions for the image's intrinsic size. MathJax's ex units
  // depend on a surrounding font, which a standalone SVG does not have.
  adaptor.setAttribute(svg, 'width', String(width / 25));
  adaptor.setAttribute(svg, 'height', String(height / 25));
  adaptor.removeAttribute(svg, 'style');
  adaptor.setAttribute(svg, 'color', '#1b1b1f');
  return { latex, width: width / 1000, height: height / 1000, svgBase64: Buffer.from(adaptor.outerHTML(svg)).toString('base64') };
}

/** Rebuild the declared assets from their source before the step refers to them. */
export function renderFormulaAssets(step: Step, fileIds: string[]) {
  const assets = new Map<string, Buffer>();
  const elements = new Map(step.elements.filter((element) => !element.isDeleted && element.fileId).map((element) => [element.fileId, element]));
  for (const id of new Set(fileIds)) {
    const element = elements.get(id);
    const formula = element && readFormula(element);
    const path = `assets/${id}.svg`;
    if (!formula || step.files[id]?.path !== path || step.files[id]?.mimeType !== FORMULA_MIME_TYPE) {
      throw new ApiError(422, 'INVALID_FORMULA_ASSET', 'Each formula asset needs a live formula image and an SVG manifest entry.');
    }
    const rendered = renderFormula(formula.latex);
    if (rendered.width !== formula.width || rendered.height !== formula.height) {
      throw new ApiError(422, 'INVALID_FORMULA_ASSET', 'Formula dimensions do not match the rendered image.');
    }
    assets.set(path, Buffer.from(rendered.svgBase64, 'base64'));
  }
  return assets;
}
