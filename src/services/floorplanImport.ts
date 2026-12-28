let legacyPdfWorkerReady = false;

async function loadPdfJsLazy() {
  const [pdfjsLib, workerMod] = await Promise.all([
    import('pdfjs-dist'),
    import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
  ]);
  if (!legacyPdfWorkerReady) {
    // Offline-first PDF.js worker bundled locally by Vite (zero external CDN dependency)
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
    legacyPdfWorkerReady = true;
  }
  return pdfjsLib;
}

export interface ImportedFloorplan {
  dataUrl: string;
  fileName: string;
  naturalWidth: number;
  naturalHeight: number;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Impossibile leggere il file immagine.'));
      }
    };
    reader.onerror = () => reject(new Error('Errore durante la lettura del file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error('Immagine planimetria non valida o corrotta.'));
    img.src = dataUrl;
  });
}

async function renderPdfFirstPage(file: File): Promise<ImportedFloorplan> {
  const pdfjsLib = await loadPdfJsLazy();
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(arrayBuffer) });
  let pdf: Awaited<typeof loadingTask.promise> | null = null;
  let page: Awaited<ReturnType<Awaited<typeof loadingTask.promise>['getPage']>> | null = null;

  try {
    pdf = await loadingTask.promise;
    page = await pdf.getPage(1);

    const baseViewport = page.getViewport({ scale: 1 });
    // Aim for crisp technical blueprint clarity while capping memory at 3200px max side
    const maxDimension = 3200;
    const targetScale = Math.min(
      2.5,
      maxDimension / Math.max(baseViewport.width, baseViewport.height, 1),
    );
    const viewport = page.getViewport({ scale: Math.max(1, targetScale) });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);

    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Impossibile inizializzare il contesto Canvas 2D per il PDF.');
    }

    // Fill pure white drafting background so transparent PDFs stay readable
    context.fillStyle = '#FFFFFF';
    context.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: context,
      viewport,
    }).promise;

    const dataUrl = canvas.toDataURL('image/png');
    return {
      dataUrl,
      fileName: file.name,
      naturalWidth: canvas.width,
      naturalHeight: canvas.height,
    };
  } finally {
    page?.cleanup();
    if (pdf) {
      await pdf.destroy();
    } else {
      await loadingTask.destroy().catch(() => {});
    }
  }
}

/**
 * Loads a PNG, JPG, WebP, or single-page PDF floorplan completely offline.
 */
export async function importFloorplanFile(file: File): Promise<ImportedFloorplan> {
  const lower = file.name.toLowerCase();
  const isPdf = file.type === 'application/pdf' || lower.endsWith('.pdf');

  if (isPdf) {
    return renderPdfFirstPage(file);
  }

  const isImage =
    file.type.startsWith('image/') ||
    lower.endsWith('.png') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.jpeg') ||
    lower.endsWith('.webp');

  if (!isImage) {
    throw new Error('Formato non supportato. Seleziona un file PNG, JPG o PDF.');
  }

  const dataUrl = await readFileAsDataUrl(file);
  const { width, height } = await loadImageDimensions(dataUrl);
  return {
    dataUrl,
    fileName: file.name,
    naturalWidth: width,
    naturalHeight: height,
  };
}
