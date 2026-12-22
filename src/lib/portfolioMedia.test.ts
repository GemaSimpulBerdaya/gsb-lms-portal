import { describe, expect, it } from "bun:test";
import {
  getPortfolioExternalLink,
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
    expect(getPortfolioExternalLink(item)).toBeNull();
  });

  it("handles combined UploadThing photo and Google Drive link", () => {
    const item = {
      storageType: "UPLOADTHING",
      fileUrl: "https://demo.ufs.sh/f/123",
      fileUrls: ["https://demo.ufs.sh/f/123"],
      externalLink: "https://docs.google.com/presentation/d/1/edit",
    };
    expect(getPortfolioPhotos(item)).toEqual(["https://demo.ufs.sh/f/123"]);
    expect(getPortfolioExternalLink(item)).toBe("https://docs.google.com/presentation/d/1/edit");
    expect(isGoogleDriveUrl(item.externalLink)).toBe(true);
  });

  it("normalizes protocol-less Google Drive links and validates http(s) URLs", () => {
    const normalized = normalizeExternalLinkInput("drive.google.com/file/d/1/view");
    expect(normalized).toBe("https://drive.google.com/file/d/1/view");
    expect(isValidHttpUrl(normalized)).toBe(true);
    expect(isValidHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isValidHttpUrl("not a url")).toBe(false);
  });
});
