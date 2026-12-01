import { z } from 'zod';

export const formulaSourceSchema = z.string().max(4000).trim().min(1);
export const DEFAULT_FORMULA_SIZE = 36;

/** Intrinsic dimensions in em units, so a source edit keeps the image's scale. */
export type Formula = { latex: string; width: number; height: number };
export type RenderedFormula = Formula & { svgBase64: string };

export const FORMULA_MIME_TYPE = 'image/svg+xml';

export function readFormula(element: { type: string; customData?: unknown }): Formula | undefined {
  if (element.type !== 'image' || !element.customData || typeof element.customData !== 'object') return;
  const formula = (element.customData as { pasoFormula?: Partial<Formula> | null }).pasoFormula;
  if (!formula || typeof formula.latex !== 'string' || typeof formula.width !== 'number' || typeof formula.height !== 'number') return;
  if (!Number.isFinite(formula.width) || !Number.isFinite(formula.height) || formula.width <= 0 || formula.height <= 0) return;
  return { latex: formula.latex, width: formula.width, height: formula.height };
}

export function formulaImage(formula: Formula, widthScale: number, heightScale = widthScale) {
  const { latex, width, height } = formula;
  return {
    width: width * widthScale, height: height * heightScale,
    customData: { pasoFormula: { latex, width, height } },
  };
}
