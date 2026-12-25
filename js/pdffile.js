// Scelta e lettura di un file PDF nel browser (usata da Importa PDF squadra e Importa lista). pdf.js si carica solo quando serve.
import { openPdf, extractPages } from './pdfread.js';

let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('../vendor/pdfjs/pdf.min.mjs').then((m) => {
      m.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
      return m;
    });
    pdfjsPromise.catch(() => { pdfjsPromise = null; });
  }
  return pdfjsPromise;
}

export function pickPdf() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/pdf,.pdf';
    input.hidden = true;
    let done = false;
    const finish = (f) => { if (done) return; done = true; input.remove(); resolve(f); };
    input.addEventListener('change', () => finish(input.files && input.files[0] ? input.files[0] : null));
    input.addEventListener('cancel', () => finish(null));
    document.body.appendChild(input);
    input.click();
  });
}

// -> { doc, pages, title }. Chi chiama chiude `doc` con closePdf quando ha finito.
export async function readPdf(file) {
  const pdfjs = await loadPdfjs();
  const doc = await openPdf(pdfjs, await file.arrayBuffer());
  return { doc, ...await extractPages(pdfjs, doc) };
}

// In pdf.js 6 si chiude dal loadingTask (doc.destroy non esiste piu').
export const closePdf = (doc) => doc.loadingTask.destroy().catch((err) => console.warn('PDF non chiuso', err));
