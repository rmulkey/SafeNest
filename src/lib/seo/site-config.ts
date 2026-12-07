/**
 * Site-wide configuration for SEO metadata generation.
 * Uses NEXT_PUBLIC_SITE_URL environment variable when available,
 * falls back to the production domain.
 */
export const SITE_URL =
  process.env.NEXT_PUBLIC_SITE_URL || "https://safenesttoys.com";

export const SITE_NAME = "SafeNest Toys";
/** The one way to reach the founders. The site has no contact form (F-02). */
export const CONTACT_EMAIL = "hello@safenesttoys.com";

/**
 * cacheTag for the /llms.txt render. Lives here because a route file may only
 * export its handlers; the Sanity webhook expires this tag on every publish.
 */
export const LLMS_TXT_CACHE_TAG = "llms-txt";

/**
 * Trust line printed on the generated share images. One source, because image
 * text is invisible to the rendered-output scanner and two hand-typed copies
 * both carried "Independently safety-scored". SafeNest scores toys itself and
 * is not a third party to its own scores.
 */
export const OG_TAGLINE = "Parent-researched · Recall-checked · Built by parents";
