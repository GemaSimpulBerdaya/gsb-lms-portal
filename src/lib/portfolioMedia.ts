export type PortfolioMediaLike = {
  storageType?: string;
  fileUrl?: string;
  fileUrls?: string[];
  pdfUrls?: string[];
  thumbnailUrl?: string;
  externalLink?: string;
  mimeHint?: string;
};

export function isImageFileUrl(url?: string | null): boolean {
  if (!url) return false;
  return /\.(png|jpe?g|gif|webp|avif)(\?|$)/i.test(url.trim());
}

export function isPdfFileUrl(url?: string | null): boolean {
  if (!url) return false;
  return /\.pdf(\?|$)/i.test(url.trim());
}

export function isUploadThingUrl(url?: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase();
    return host === "ufs.sh" || host.endsWith(".ufs.sh") || host === "utfs.io";
  } catch {
    return false;
  }
}

export function isGoogleDriveUrl(url?: string | null): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase();
    return (
      host === "drive.google.com" ||
      host === "docs.google.com" ||
      host.endsWith(".drive.google.com")
    );
  } catch {
    return false;
  }
}

/**
 * Ekstrak FILE_ID dari link file Google Drive / Google Docs / Google Slides.
 * Mengembalikan `null` untuk link folder (`/drive/folders/...`) atau link non-Google.
 */
export function extractGoogleDriveFileId(url?: string | null): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname;

    if (host === "drive.google.com" || host.endsWith(".drive.google.com")) {
      if (/\/folders\//i.test(path)) return null;
      const fileMatch = path.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
      if (fileMatch?.[1]) return fileMatch[1];
      const idParam = parsed.searchParams.get("id");
      if (idParam && /^[a-zA-Z0-9_-]+$/.test(idParam)) return idParam;
      return null;
    }

    if (host === "docs.google.com") {
      const docMatch = path.match(/\/(?:presentation|document|spreadsheets)\/d\/([a-zA-Z0-9_-]+)/);
      if (docMatch?.[1]) return docMatch[1];
      return null;
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * URL thumbnail gambar Google Drive (bekerja untuk file gambar, PDF halaman 1,
 * Docs, Slides, dan Video yang aksesnya publik "Anyone with the link").
 */
export function getGoogleDriveThumbnailUrl(
  url?: string | null,
  width = 1200
): string | null {
  const id = extractGoogleDriveFileId(url);
  if (!id) return null;
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(id)}&sz=w${width}`;
}

/**
 * URL download/export untuk cek & ambil PDF asli dari Google Drive / Slides / Docs.
 */
export function getGoogleDriveDownloadInfo(
  url?: string | null
): { url: string; expectPdf: boolean } | null {
  if (!url) return null;
  const id = extractGoogleDriveFileId(url);
  if (!id) return null;
  try {
    const parsed = new URL(url.trim());
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname;
    if (host === "docs.google.com") {
      if (/\/presentation\/d\//i.test(path)) {
        return {
          url: `https://docs.google.com/presentation/d/${encodeURIComponent(id)}/export/pdf`,
          expectPdf: true,
        };
      }
      if (/\/document\/d\//i.test(path)) {
        return {
          url: `https://docs.google.com/document/d/${encodeURIComponent(id)}/export?format=pdf`,
          expectPdf: true,
        };
      }
      return null;
    }
    return {
      url: `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`,
      expectPdf: false,
    };
  } catch {
    return null;
  }
}

/**
 * Normalisasi input link eksternal (Google Drive / link lain).
 * Jika pengguna menempel `drive.google.com/...` tanpa protokol, otomatis tambah `https://`.
 */
export function normalizeExternalLinkInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^(drive|docs)\.google\.com\//i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function isValidHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Ambil daftar URL file PDF yang di-upload langsung untuk karya ini.
 */
export function getPortfolioPdfs(item: PortfolioMediaLike): string[] {
  if (Array.isArray(item.pdfUrls) && item.pdfUrls.length > 0) {
    return item.pdfUrls.filter(Boolean);
  }
  if (item.mimeHint === "application/pdf" && item.fileUrl?.trim()) {
    return [item.fileUrl.trim()];
  }
  const rawUrls =
    Array.isArray(item.fileUrls) && item.fileUrls.length > 0
      ? item.fileUrls.filter(Boolean)
      : item.fileUrl
        ? [item.fileUrl]
        : [];
  return rawUrls.filter((url) => isPdfFileUrl(url));
}

/**
 * Ambil daftar URL foto yang aman dirender di elemen <img> / PDF <Image>.
 * Karya PDF-only atau link-only (mis. Google Drive) akan mengembalikan array kosong `[]`.
 */
export function getPortfolioPhotos(item: PortfolioMediaLike): string[] {
  const pdfSet = new Set(getPortfolioPdfs(item));
  const rawUrls = Array.isArray(item.fileUrls)
    ? item.fileUrls.filter((u) => Boolean(u) && !pdfSet.has(u))
    : [];

  if (rawUrls.length > 0) {
    if (item.storageType === "UPLOADTHING") return rawUrls;
    return rawUrls.filter((url) => isImageFileUrl(url) || isUploadThingUrl(url));
  }

  // Fallback legacy item tanpa `fileUrls`
  if (item.fileUrl && !pdfSet.has(item.fileUrl)) {
    if (item.storageType === "UPLOADTHING" && item.mimeHint !== "application/pdf") {
      return [item.fileUrl];
    }
    if (isImageFileUrl(item.fileUrl) || isUploadThingUrl(item.fileUrl)) {
      return [item.fileUrl];
    }
  }

  return [];
}

/**
 * Ambil URL link eksternal (Google Drive / tautan luar) jika tersedia.
 * Mendukung field baru `externalLink` maupun data lama `storageType === "EXTERNAL_LINK"`.
 */
export function getPortfolioExternalLink(item: PortfolioMediaLike): string | null {
  if (item.externalLink?.trim()) {
    return item.externalLink.trim();
  }
  if (item.storageType === "UPLOADTHING") {
    return null;
  }
  if (
    item.fileUrl?.trim() &&
    !isImageFileUrl(item.fileUrl) &&
    !isPdfFileUrl(item.fileUrl) &&
    !isUploadThingUrl(item.fileUrl)
  ) {
    return item.fileUrl.trim();
  }
  return null;
}
