import type { PdfTextItem } from './erste-pdf'

// Positioned text of every page, read in the browser so the statement never
// leaves the device. pdfjs runs on the main thread ("fake worker"): it picks
// up the worker module from globalThis, which avoids serving a separate
// worker file. A 16-page statement takes well under a second.
export async function extractPdfItems (file: File): Promise<PdfTextItem[]> {
  const g = globalThis as { pdfjsWorker?: unknown }
  g.pdfjsWorker ??= await import('pdfjs-dist/build/pdf.worker.min.mjs')
  const { getDocument } = await import('pdfjs-dist')

  const task = getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  const pdf = await task.promise
  const items: PdfTextItem[] = []
  try {
    for (let page = 1; page <= pdf.numPages; page++) {
      const content = await (await pdf.getPage(page)).getTextContent()
      for (const item of content.items) {
        if (!('str' in item)) continue
        items.push({
          str: item.str,
          x: item.transform[4],
          y: item.transform[5],
          width: item.width,
          page
        })
      }
    }
  } finally {
    await task.destroy()
  }
  return items
}
