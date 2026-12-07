import { describe, it, expect } from "vitest";
import { NOT_THE_PRODUCT_RE } from "./not-the-product.mjs";

describe("NOT_THE_PRODUCT_RE", () => {
  it("matches stock, AI, render and illustrative wording and file names", () => {
    for (const s of [
      "Photo: Shutterstock",
      "shutterstock_1234567.jpg",
      "istockphoto-123456-612x612.jpg",
      "Getty Images",
      "Unsplash",
      "Pexels",
      "Adobe Stock",
      "stock_photo.jpg",
      "AI image",
      "AI-generated",
      "Image created with AI",
      "Midjourney render",
      "DALL-E",
      "3D render",
      "product mockup",
      "Illustrative image",
      "placeholder.png",
    ]) {
      expect(s, s).toMatch(NOT_THE_PRODUCT_RE);
    }
  });

  it("accepts the brand credits and the owners' own-photo caption", () => {
    for (const s of [
      "Image courtesy of Melissa & Doug",
      "Courtesy of Hape",
      "Photographed by SafeNest. This is not a safety test.",
      "SAMPLE ONLY - not a real credit line",
      "Fisher-Price Sensory Rock-a-Stack",
      "livestock-farm-set.jpg",
    ]) {
      expect(s, s).not.toMatch(NOT_THE_PRODUCT_RE);
    }
  });
});
