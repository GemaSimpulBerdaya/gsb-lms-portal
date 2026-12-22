export type PortfolioMediaLike = {
  storageType?: string;
  fileUrl?: string;
  fileUrls?: string[];
  thumbnailUrl?: string;
  externalLink?: string;
};

export function isImageFileUrl(url?: string | null): boolean {
  if (!url) return false;
  return /\.(png|jpe?g|gif|webp|avif)(\?|$)/i.test(url.trim());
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
 * Ambil daftar URL foto yang aman dirender di elemen <img> / PDF <Image>.
 * Karya link-only (mis. Google Drive) akan mengembalikan array kosong `[]`.
 */
export function getPortfolioPhotos(item: PortfolioMediaLike): string[] {
  const rawUrls =
    Array.isArray(item.fileUrls) && item.fileUrls.length > 0
      ? item.fileUrls.filter(Boolean)
      : item.fileUrl
        ? [item.fileUrl]
        : [];

  if (item.storageType === "UPLOADTHING") {
    return rawUrls;
  }

  return rawUrls.filter((url) => isImageFileUrl(url) || isUploadThingUrl(url));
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
  if (item.fileUrl?.trim() && !isImageFileUrl(item.fileUrl) && !isUploadThingUrl(item.fileUrl)) {
    return item.fileUrl.trim();
  }
  return null;
}
