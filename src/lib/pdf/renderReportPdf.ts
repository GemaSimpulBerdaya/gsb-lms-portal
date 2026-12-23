import React from "react";
import { renderToStream } from "@react-pdf/renderer";
import { PDFDocument } from "pdf-lib";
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

function isPdfBuffer(buf: Buffer): boolean {
  if (buf.length < 5) return false;
  const header = buf.subarray(0, 16).toString("latin1");
  return header.includes("%PDF-");
}

function detectSupportedImageMime(buf: Buffer): "image/png" | "image/jpeg" | null {
  if (buf.length < 4) return null;
  // PNG: 89 50 4E 47
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  return null;
}

async function fetchBufferWithLimit(
  url: string,
  maxBytes: number,
  accept = "*/*"
): Promise<{ buffer: Buffer; contentType: string } | null> {
  try {
    const res = await fetch(url, {
      redirect: "follow",
      headers: { Accept: accept },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;

    const declaredLen = Number(res.headers.get("content-length") || 0);
    if (declaredLen > maxBytes) return null;

    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength === 0 || arrayBuf.byteLength > maxBytes) return null;

    return {
      buffer: Buffer.from(arrayBuf),
      contentType: (res.headers.get("content-type") || "").toLowerCase(),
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

/**
 * Resolve media karya siswa sebelum render PDF:
 *  1. Download file PDF yang di-upload langsung (`pdfUrls`) untuk digabung ke akhir rapor.
 *  2. Untuk link Google Drive / Slides / Docs publik:
 *     - Ambil thumbnail PNG/JPEG (halaman 1 untuk PDF/Slides, atau gambar langsung) agar tampil di Lampiran 6.
 *     - Jika file Drive-nya adalah PDF atau Google Slides/Docs, download PDF-nya agar seluruh halaman/slide ikut digabung ke akhir rapor.
 */
async function resolvePortfolioForPdf(
  payload: ReportPayload
): Promise<{ resolvedPayload: ReportPayload; pdfAttachments: Buffer[] }> {
  const items = payload.portfolio || [];
  if (items.length === 0) {
    return { resolvedPayload: payload, pdfAttachments: [] };
  }

  const pdfAttachments: Buffer[] = [];
  const seenPdfUrls = new Set<string>();
  const resolvedItems: PortfolioItem[] = [];

  for (const item of items) {
    let nextThumbnail = item.thumbnailUrl;
    let attachedToPdf = false;

    // 1. Uploaded PDF files (UploadThing)
    const uploadedPdfs = Array.isArray(item.pdfUrls) ? item.pdfUrls : [];
    for (const pdfUrl of uploadedPdfs) {
      if (!pdfUrl) continue;
      if (seenPdfUrls.has(pdfUrl)) {
        attachedToPdf = true;
        continue;
      }
      const fetched = await fetchBufferWithLimit(pdfUrl, MAX_PDF_BYTES, "application/pdf,*/*");
      if (fetched && isPdfBuffer(fetched.buffer)) {
        seenPdfUrls.add(pdfUrl);
        pdfAttachments.push(fetched.buffer);
        attachedToPdf = true;
      }
    }

    // 2. Google Drive / Google Slides / Google Docs link (public "Anyone with the link")
    const driveUrl = item.externalLink || (!nextThumbnail ? item.fileUrl : undefined);
    if (driveUrl && extractGoogleDriveFileId(driveUrl)) {
      if (!nextThumbnail) {
        const thumbUrl = getGoogleDriveThumbnailUrl(driveUrl, 1200);
        if (thumbUrl) {
          const thumbRes = await fetchBufferWithLimit(
            thumbUrl,
            MAX_IMAGE_BYTES,
            "image/png,image/jpeg;q=0.9"
          );
          if (thumbRes) {
            const mime = detectSupportedImageMime(thumbRes.buffer);
            if (mime) {
              nextThumbnail = `data:${mime};base64,${thumbRes.buffer.toString("base64")}`;
            }
          }
        }
      }

      const downloadInfo = getGoogleDriveDownloadInfo(driveUrl);
      if (downloadInfo && !seenPdfUrls.has(downloadInfo.url)) {
        const dlRes = await fetchBufferWithLimit(
          downloadInfo.url,
          MAX_PDF_BYTES,
          downloadInfo.expectPdf ? "application/pdf" : "application/pdf,image/png,image/jpeg,*/*"
        );
        if (dlRes) {
          if (isPdfBuffer(dlRes.buffer)) {
            seenPdfUrls.add(downloadInfo.url);
            pdfAttachments.push(dlRes.buffer);
            attachedToPdf = true;
          } else if (!nextThumbnail) {
            const mime = detectSupportedImageMime(dlRes.buffer);
            if (mime) {
              nextThumbnail = `data:${mime};base64,${dlRes.buffer.toString("base64")}`;
            }
          }
        }
      }
    }

    resolvedItems.push({
      ...item,
      thumbnailUrl: nextThumbnail,
      attachedToPdf: attachedToPdf || undefined,
    });
  }

  return {
    resolvedPayload: {
      ...payload,
      portfolio: resolvedItems,
    },
    pdfAttachments,
  };
}

/**
 * Render rapor PDF lengkap untuk 1 siswa menjadi Buffer.
 * Otomatis menyertakan thumbnail Google Drive di Lampiran 6 dan menggabungkan
 * seluruh halaman file PDF karya siswa (UploadThing & Google Drive/Slides publik)
 * di akhir dokumen rapor.
 */
export async function renderReportPdfBuffer(payload: ReportPayload): Promise<Buffer> {
  const { resolvedPayload, pdfAttachments } = await resolvePortfolioForPdf(payload);

  const stream = await renderToStream(
    React.createElement(ReportDocument, { data: resolvedPayload }) as unknown as Parameters<
      typeof renderToStream
    >[0]
  );
  const baseBuffer = await streamToBuffer(stream);

  if (pdfAttachments.length === 0) {
    return baseBuffer;
  }

  try {
    const mergedPdf = await PDFDocument.load(baseBuffer);
    let appendedPages = 0;

    for (const attachmentBuf of pdfAttachments) {
      try {
        const srcPdf = await PDFDocument.load(attachmentBuf, {
          ignoreEncryption: true,
        });
        const pageIndices = srcPdf.getPageIndices();
        if (pageIndices.length === 0) continue;
        const copiedPages = await mergedPdf.copyPages(srcPdf, pageIndices);
        for (const page of copiedPages) {
          mergedPdf.addPage(page);
          appendedPages += 1;
        }
      } catch (err) {
        console.warn("Gagal menggabungkan lampiran PDF karya siswa:", err);
      }
    }

    if (appendedPages === 0) {
      return baseBuffer;
    }

    return Buffer.from(await mergedPdf.save());
  } catch (err) {
    console.warn("Gagal memproses merge PDF rapor, fallback ke PDF dasar:", err);
    return baseBuffer;
  }
}
