/**
 * Wording and file names that say an image is not the product itself (panel
 * idea 6): a stock library, an AI tool, a render or mock-up, an illustration,
 * a lookalike or a placeholder. scripts/record-brand-response.mjs refuses a
 * credit line or asset metadata that matches, and its --audit reports one.
 *
 * Words match only where no letter touches them, so "stock_photo.jpg" and
 * "3D render" match and "livestock" does not. Library and tool names match
 * anywhere, so "shutterstock_1234567.jpg" and "istockphoto-123-612x612.jpg"
 * match.
 */
export const NOT_THE_PRODUCT_RE = new RegExp(
  [
    String.raw`(?<![a-z])(?:stock|illustrat[a-z]*|representative|generated|similar|look-?alike|placeholder|render(?:s|ed|ing)?|mock-?ups?)(?![a-z])`,
    String.raw`(?<![a-z])ai[-_ ]?(?:generated|images?|photos?|art|pictures?|renders?)(?![a-z])`,
    String.raw`(?<![a-z])(?:with|by|using|via|from) ai(?![a-z])`,
    String.raw`shutterstock|istock|getty|unsplash|pexels|pixabay|freepik|depositphotos|dreamstime|bigstock|123rf|alamy|vecteezy|adobe ?stock|midjourney|dall[-·]?e|stable ?diffusion`,
  ].join("|"),
  "i"
);
