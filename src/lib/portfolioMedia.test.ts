import { describe, expect, it } from "bun:test";
import {
  extractGoogleDriveFileId,
  getGoogleDriveDownloadInfo,
  getGoogleDriveThumbnailUrl,
  getPortfolioExternalLink,
  getPortfolioPdfs,
  getPortfolioPhotos,
  isGoogleDriveUrl,
  isValidHttpUrl,
  normalizeExternalLinkInput,
} from "./portfolioMedia";

describe("portfolioMedia", () => {
  it("handles link-only Google Drive portfolio without exposing it as a photo", () => {
    const item = {
      storageType: "EXTERNAL_LINK",
      fileUrl: "https://drive.google.com/file/d/abc123/view",
      fileUrls: [],
      externalLink: "https://drive.google.com/file/d/abc123/view",
    };
    expect(getPortfolioPhotos(item)).toEqual([]);
    expect(getPortfolioPdfs(item)).toEqual([]);
    expect(getPortfolioExternalLink(item)).toBe("https://drive.google.com/file/d/abc123/view");
    expect(isGoogleDriveUrl(item.externalLink)).toBe(true);
  });

  it("handles legacy EXTERNAL_LINK entries stored in fileUrls", () => {
    const item = {
      storageType: "EXTERNAL_LINK",
      fileUrl: "https://drive.google.com/drive/folders/xyz",
      fileUrls: ["https://drive.google.com/drive/folders/xyz"],
    };
    expect(getPortfolioPhotos(item)).toEqual([]);
    expect(getPortfolioExternalLink(item)).toBe("https://drive.google.com/drive/folders/xyz");
    expect(extractGoogleDriveFileId(item.fileUrl)).toBeNull();
  });

  it("handles UploadThing photo-only portfolio", () => {
    const item = {
      storageType: "UPLOADTHING",
      fileUrl: "https://demo.ufs.sh/f/123",
      fileUrls: ["https://demo.ufs.sh/f/123", "https://demo.ufs.sh/f/456"],
    };
    expect(getPortfolioPhotos(item)).toEqual([
      "https://demo.ufs.sh/f/123",
      "https://demo.ufs.sh/f/456",
    ]);
    expect(getPortfolioPdfs(item)).toEqual([]);
    expect(getPortfolioExternalLink(item)).toBeNull();
  });

  it("handles PDF-only and combined photo+PDF+Drive portfolio", () => {
    const pdfOnly = {
      storageType: "UPLOADTHING",
      fileUrl: "https://demo.ufs.sh/f/pdf1",
      fileUrls: [],
      pdfUrls: ["https://demo.ufs.sh/f/pdf1"],
      mimeHint: "application/pdf",
    };
    expect(getPortfolioPhotos(pdfOnly)).toEqual([]);
    expect(getPortfolioPdfs(pdfOnly)).toEqual(["https://demo.ufs.sh/f/pdf1"]);
    expect(getPortfolioExternalLink(pdfOnly)).toBeNull();

    const combined = {
      storageType: "UPLOADTHING",
      fileUrl: "https://demo.ufs.sh/f/img1",
      fileUrls: ["https://demo.ufs.sh/f/img1"],
      pdfUrls: ["https://demo.ufs.sh/f/pdf1"],
      externalLink: "https://docs.google.com/presentation/d/slideId123/edit",
    };
    expect(getPortfolioPhotos(combined)).toEqual(["https://demo.ufs.sh/f/img1"]);
    expect(getPortfolioPdfs(combined)).toEqual(["https://demo.ufs.sh/f/pdf1"]);
    expect(getPortfolioExternalLink(combined)).toBe(
      "https://docs.google.com/presentation/d/slideId123/edit"
    );
  });

  it("extracts Google Drive / Slides file IDs and builds thumbnail/export URLs", () => {
    expect(extractGoogleDriveFileId("https://drive.google.com/file/d/1AbC_dEf-9/view?usp=sharing")).toBe("1AbC_dEf-9");
    expect(extractGoogleDriveFileId("https://drive.google.com/open?id=fileId42")).toBe("fileId42");
    expect(extractGoogleDriveFileId("https://drive.google.com/drive/folders/folder123")).toBeNull();
    expect(getGoogleDriveThumbnailUrl("https://drive.google.com/file/d/1AbC_dEf-9/view", 800)).toBe(
      "https://drive.google.com/thumbnail?id=1AbC_dEf-9&sz=w800"
    );
    expect(getGoogleDriveDownloadInfo("https://docs.google.com/presentation/d/slide99/edit")).toEqual({
      url: "https://docs.google.com/presentation/d/slide99/export/pdf",
      expectPdf: true,
    });
    expect(getGoogleDriveDownloadInfo("https://drive.google.com/file/d/file99/view")).toEqual({
      url: "https://drive.google.com/uc?export=download&id=file99",
      expectPdf: false,
    });
  });

  it("normalizes protocol-less Google Drive links and validates http(s) URLs", () => {
    const normalized = normalizeExternalLinkInput("drive.google.com/file/d/1/view");
    expect(normalized).toBe("https://drive.google.com/file/d/1/view");
    expect(isValidHttpUrl(normalized)).toBe(true);
    expect(isValidHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isValidHttpUrl("not a url")).toBe(false);
  });
});
