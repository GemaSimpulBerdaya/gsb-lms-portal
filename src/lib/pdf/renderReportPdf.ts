import React from "react";
import { renderToStream } from "@react-pdf/renderer";
import { PDFDocument, rgb } from "pdf-lib";
import { ReportDocument } from "./ReportTemplate";
import type { PortfolioItem, ReportPayload } from "./reportTypes";
import {
  extractGoogleDriveFileId,
  getGoogleDriveDownloadInfo,
  getGoogleDriveThumbnailUrl,
} from "@/lib/portfolioMedia";

const FETCH_TIMEOUT_MS = 8000;
const MAX_PDF_BYTES = 15 * 1024 * 1024;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

// Koordinat area embed halaman PDF pada halaman A4 (595.28 × 841.89 pt)
// Sinkron dengan padding & header `Lampiran6Page` di `ReportTemplate.tsx`.
const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const PAGE_PAD_X = 36.9;
const FOOTER_SAFE_BOTTOM = 56;
const MAIN_HEADER_TOP_OFFSET = 182;
const CONT_HEADER_TOP_OFFSET = 96;

type EmbeddedPdfSlot = {
  pdfDoc: PDFDocument;
  pageIndex: number;
  withMainHeader: boolean;
};

function isPdfBuffer(buf: Buffer): boolean {
  if (buf.length < 5) return false;
  const header = buf.subarray(0, 16).toString("latin1");
  return header.includes("%PDF-");
}

function detectSupportedImageMime(buf: Buffer): "image/png" | "image/jpeg" | null {
  if (buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  return null;
}

async function fetchBufferWithLimit(
  url: string,
  maxBytes: number,
  accept = "*/*",
  shouldReadBody?: (contentType: string) => boolean
): Promise<{ buffer: Buffer | null; contentType: string } | null> {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      headers: { Accept: accept },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      return null;
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (shouldReadBody && !shouldReadBody(contentType)) {
      await res.body?.cancel().catch(() => {});
      return { buffer: null, contentType };
    }

    const declaredLen = Number(res.headers.get("content-length") || 0);
    if (declaredLen > maxBytes) {
      await res.body?.cancel().catch(() => {});
      return { buffer: null, contentType };
    }

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > maxBytes) {
      return { buffer: null, contentType };
    }

    return {
      buffer: Buffer.from(arrayBuf),
      contentType,
    };
  } catch {
    return null;
  }
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

async function loadPdfSafe(buffer: Buffer): Promise<PDFDocument | null> {
  if (!isPdfBuffer(buffer)) return null;
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    return doc.getPageCount() > 0 ? doc : null;
  } catch (err) {
    console.warn("Gagal memuat PDF karya siswa:", err);
    return null;
  }
}

/**
 * Resolve media karya siswa sebelum render PDF:
 *  1. File PDF upload (`pdfUrls`) & file PDF / Google Slides publik di Drive:
 *     di-load lebih dulu untuk mengetahui jumlah halamannya sehingga `Lampiran6Page`
 *     menyiapkan slot halaman bergaya rapor GSB dan seluruh halaman PDF langsung
 *     tampil di bawah judul karya (tanpa kotak placeholder "DOKUMEN PDF").
 *  2. Link gambar Google Drive publik:
 *     diambil thumbnail PNG/JPEG agar langsung ter-render di kartu Lampiran 6.
 */
async function resolvePortfolioForPdf(
  payload: ReportPayload
): Promise<{ resolvedPayload: ReportPayload; embeddedSlots: EmbeddedPdfSlot[] }> {
  const items = payload.portfolio || [];
  if (items.length === 0) {
    return { resolvedPayload: payload, embeddedSlots: [] };
  }

  const seenPdfUrls = new Set<string>();
  const resolvedItems: PortfolioItem[] = [];
  const pdfEntries: Array<{ itemIndex: number; pdfDoc: PDFDocument }> = [];

  for (const item of items) {
    let nextThumbnail = item.thumbnailUrl;
    let isVideo = Boolean(item.isVideo);
    let embeddedDoc: PDFDocument | null = null;
    const extraEmbeddedItems: Array<{ item: PortfolioItem; pdfDoc: PDFDocument }> = [];

    // 1. Uploaded PDF files (UploadThing)
    const uploadedPdfs = Array.isArray(item.pdfUrls) ? item.pdfUrls : [];
    for (let idx = 0; idx < uploadedPdfs.length; idx += 1) {
      const pdfUrl = uploadedPdfs[idx];
      if (!pdfUrl || seenPdfUrls.has(pdfUrl)) continue;
      const fetched = await fetchBufferWithLimit(pdfUrl, MAX_PDF_BYTES, "application/pdf,*/*");
      const doc = fetched?.buffer ? await loadPdfSafe(fetched.buffer) : null;
      if (!doc) continue;
      seenPdfUrls.add(pdfUrl);

      if (item.isPdf && !embeddedDoc) {
        embeddedDoc = doc;
      } else {
        // Jika karya punya foto + PDF sekaligus, jadikan PDF sebagai item embed terpisah
        extraEmbeddedItems.push({
          item: {
            ...item,
            _id: `${item._id}-att-${idx}`,
            title: uploadedPdfs.length > 1 ? `${item.title} (PDF ${idx + 1})` : item.title,
            fileUrl: pdfUrl,
            fileUrls: [],
            pdfUrls: [pdfUrl],
            thumbnailUrl: undefined,
            isPdf: true,
            attachedToPdf: true,
            embeddedPdfPages: doc.getPageCount(),
          },
          pdfDoc: doc,
        });
      }
    }

    // 2. Google Drive / Google Slides / Google Docs link (public "Anyone with the link")
    const driveUrl = item.externalLink || (!nextThumbnail && !item.isPdf ? item.fileUrl : undefined);
    if (driveUrl && extractGoogleDriveFileId(driveUrl)) {
      // Ambil thumbnail dulu (ringan ~50-200KB, bekerja untuk foto, video, PDF, Docs, Slides).
      if (!nextThumbnail) {
        const thumbUrl = getGoogleDriveThumbnailUrl(driveUrl, 1200);
        if (thumbUrl) {
          const thumbRes = await fetchBufferWithLimit(
            thumbUrl,
            MAX_IMAGE_BYTES,
            "image/png,image/jpeg;q=0.9",
            (ct) => ct.startsWith("image/")
          );
          if (thumbRes?.buffer) {
            const mime = detectSupportedImageMime(thumbRes.buffer);
            if (mime) {
              nextThumbnail = `data:${mime};base64,${thumbRes.buffer.toString("base64")}`;
            }
          }
        }
      }

      // Probe download/export URL hanya untuk cek apakah file berupa PDF/Slides (embed semua halaman)
      // atau video (skip download MP4 agar tidak lambat, cukup pakai thumbnail + label "Tonton Video").
      const downloadInfo = getGoogleDriveDownloadInfo(driveUrl);
      if (downloadInfo && !seenPdfUrls.has(downloadInfo.url)) {
        const dlRes = await fetchBufferWithLimit(
          downloadInfo.url,
          MAX_PDF_BYTES,
          downloadInfo.expectPdf ? "application/pdf" : "application/pdf,image/png,image/jpeg,*/*",
          (ct) => {
            if (ct.startsWith("video/") || ct.startsWith("audio/")) return false;
            if (ct.includes("application/pdf") || ct.includes("application/octet-stream")) return true;
            if (!nextThumbnail && (ct.includes("image/png") || ct.includes("image/jpeg"))) return true;
            return false;
          }
        );
        if (dlRes) {
          if (dlRes.contentType.startsWith("video/")) {
            isVideo = true;
          } else if (dlRes.buffer) {
            const doc = await loadPdfSafe(dlRes.buffer);
            if (doc) {
              seenPdfUrls.add(downloadInfo.url);
              if (!item.thumbnailUrl && !embeddedDoc) {
                embeddedDoc = doc;
                nextThumbnail = undefined;
              } else {
                extraEmbeddedItems.push({
                  item: {
                    ...item,
                    _id: `${item._id}-drive-pdf`,
                    fileUrl: driveUrl,
                    fileUrls: [],
                    pdfUrls: [],
                    thumbnailUrl: undefined,
                    isPdf: false,
                    attachedToPdf: true,
                    embeddedPdfPages: doc.getPageCount(),
                  },
                  pdfDoc: doc,
                });
              }
            } else if (!nextThumbnail) {
              const mime = detectSupportedImageMime(dlRes.buffer);
              if (mime) {
                nextThumbnail = `data:${mime};base64,${dlRes.buffer.toString("base64")}`;
              }
            }
          }
        }
      }
    }

    const currentIndex = resolvedItems.length;
    resolvedItems.push({
      ...item,
      thumbnailUrl: nextThumbnail,
      isVideo: isVideo || undefined,
      attachedToPdf: embeddedDoc ? true : undefined,
      embeddedPdfPages: embeddedDoc ? embeddedDoc.getPageCount() : undefined,
    });
    if (embeddedDoc) {
      pdfEntries.push({ itemIndex: currentIndex, pdfDoc: embeddedDoc });
    }

    for (const extra of extraEmbeddedItems) {
      const extraIndex = resolvedItems.length;
      resolvedItems.push(extra.item);
      pdfEntries.push({ itemIndex: extraIndex, pdfDoc: extra.pdfDoc });
    }
  }

  // Hitung urutan slot persis sama dengan `Lampiran6Page` di `ReportTemplate.tsx`
  const hasCardItems = resolvedItems.some(
    (p) => !(typeof p.embeddedPdfPages === "number" && p.embeddedPdfPages > 0)
  );
  const embeddedSlots: EmbeddedPdfSlot[] = [];
  for (const entry of pdfEntries) {
    const count = entry.pdfDoc.getPageCount();
    for (let pageIndex = 0; pageIndex < count; pageIndex += 1) {
      embeddedSlots.push({
        pdfDoc: entry.pdfDoc,
        pageIndex,
        withMainHeader: !hasCardItems && embeddedSlots.length === 0,
      });
    }
  }

  return {
    resolvedPayload: {
      ...payload,
      portfolio: resolvedItems,
    },
    embeddedSlots,
  };
}

/**
 * Render rapor PDF lengkap untuk 1 siswa menjadi Buffer.
 * Halaman PDF karya siswa (upload langsung maupun Google Drive/Slides publik)
 * langsung di-embed di bawah judul karya pada halaman Lampiran 6.
 */
export async function renderReportPdfBuffer(payload: ReportPayload): Promise<Buffer> {
  const { resolvedPayload, embeddedSlots } = await resolvePortfolioForPdf(payload);

  const stream = await renderToStream(
    React.createElement(ReportDocument, { data: resolvedPayload }) as unknown as Parameters<
      typeof renderToStream
    >[0]
  );
  const baseBuffer = await streamToBuffer(stream);

  if (embeddedSlots.length === 0) {
    return baseBuffer;
  }

  try {
    const mergedPdf = await PDFDocument.load(baseBuffer);
    const totalPages = mergedPdf.getPageCount();
    const startPageIndex = totalPages - embeddedSlots.length;
    if (startPageIndex < 0) return baseBuffer;

    for (let i = 0; i < embeddedSlots.length; i += 1) {
      const slot = embeddedSlots[i];
      const targetPage = mergedPdf.getPage(startPageIndex + i);
      const { width: pageWidth, height: pageHeight } = targetPage.getSize();
      const effectiveWidth = pageWidth || A4_WIDTH;
      const effectiveHeight = pageHeight || A4_HEIGHT;

      try {
        const srcPage = slot.pdfDoc.getPage(slot.pageIndex);
        const embeddedPage = await mergedPdf.embedPage(srcPage);
        if (embeddedPage.width <= 0 || embeddedPage.height <= 0) continue;

        const topOffset = slot.withMainHeader
          ? MAIN_HEADER_TOP_OFFSET
          : CONT_HEADER_TOP_OFFSET;
        const boxW = effectiveWidth - PAGE_PAD_X * 2;
        const boxH = effectiveHeight - topOffset - FOOTER_SAFE_BOTTOM;
        if (boxW <= 0 || boxH <= 0) continue;

        const scale = Math.min(boxW / embeddedPage.width, boxH / embeddedPage.height);
        const drawW = embeddedPage.width * scale;
        const drawH = embeddedPage.height * scale;
        const drawX = PAGE_PAD_X + (boxW - drawW) / 2;
        const drawY = effectiveHeight - topOffset - drawH;

        // Latar putih & bingkai tipis agar halaman PDF karya kontras rapi di atas grid rapor
        targetPage.drawRectangle({
          x: drawX,
          y: drawY,
          width: drawW,
          height: drawH,
          color: rgb(1, 1, 1),
          borderColor: rgb(0.886, 0.91, 0.941),
          borderWidth: 0.75,
        });
        targetPage.drawPage(embeddedPage, {
          x: drawX,
          y: drawY,
          width: drawW,
          height: drawH,
        });
      } catch (err) {
        console.warn("Gagal meng-embed halaman PDF karya siswa:", err);
      }
    }

    return Buffer.from(await mergedPdf.save());
  } catch (err) {
    console.warn("Gagal memproses embed PDF rapor, fallback ke PDF dasar:", err);
    return baseBuffer;
  }
}
