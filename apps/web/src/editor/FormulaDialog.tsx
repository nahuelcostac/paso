import { useEffect, useId, useState } from 'react';
import { FORMULA_MIME_TYPE, type RenderedFormula } from '@paso/shared';
import { Dialog } from '../components/Dialog';
import { ApiRequestError, type ApiClient } from '../lib/api';

export const formulaDataURL = (formula: RenderedFormula) => `data:${FORMULA_MIME_TYPE};base64,${formula.svgBase64}` as const;

export function FormulaDialog({ api, initial, onSave, onClose }: {
  api: ApiClient;
  initial?: string;
  onSave: (formula: RenderedFormula) => void;
  onClose: () => void;
}) {
  const [latex, setLatex] = useState(initial ?? '');
  const [result, setResult] = useState<{ source: string; formula?: RenderedFormula; error?: string }>();
  const [saveError, setSaveError] = useState<string>();
  const source = latex.trim();
  const fieldId = useId();
  const preview = result?.source === source ? result.formula : undefined;
  const error = saveError ?? (result?.source === source ? result.error : undefined);

  useEffect(() => {
    if (!source) return;
    const request = new AbortController();
    const delay = window.setTimeout(() => {
      void api.renderFormula(source, request.signal).then((formula) => {
        if (!request.signal.aborted) setResult({ source, formula });
      }, (error: unknown) => {
        if (!request.signal.aborted) {
          setResult({ source, error: error instanceof ApiRequestError && error.code === 'INVALID_LATEX'
            ? error.message : 'Could not render the formula. Try editing the LaTeX.' });
        }
      });
    }, 160);
    return () => { window.clearTimeout(delay); request.abort(); };
  }, [api, source]);

  return <Dialog role="dialog" title={initial === undefined ? 'Insert formula' : 'Edit formula'} onClose={onClose} className="formula-dialog">
    <form onSubmit={(event) => {
      event.preventDefault();
      if (!preview) return;
      try { onSave(preview); }
      catch (error) { setSaveError(error instanceof Error ? error.message : 'Could not save the formula.'); }
    }}>
      <label htmlFor={fieldId}>LaTeX</label>
      <textarea id={fieldId} data-autofocus value={latex} maxLength={4000} rows={4} spellCheck={false}
        placeholder={String.raw`\frac{a}{b}`} onChange={(event) => { setLatex(event.target.value); setSaveError(undefined); }} />
      <div className="formula-dialog__preview" aria-label="Preview" aria-busy={Boolean(source && !preview && !error)}>
        {preview && <img src={formulaDataURL(preview)} alt="Formula preview" />}
      </div>
      {error && <p className="dialog__error" role="alert">{error}</p>}
      <div className="dialog__actions">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn btn--primary" disabled={!preview}>{initial === undefined ? 'Insert' : 'Save'}</button>
      </div>
    </form>
  </Dialog>;
}
