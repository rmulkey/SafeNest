/**
 * Which consent-gated analytics tools this build can actually load.
 *
 * AnalyticsProvider loads Google Analytics, PostHog and the Meta Pixel only when
 * their NEXT_PUBLIC_* IDs are set, and production has none of them set. The
 * consent banner and /privacy named all three anyway, so both described tools
 * that never ran. They now read this list, built from the same three env reads
 * as AnalyticsProvider, so the text follows the build: set an ID and the tool
 * is named again.
 *
 * NEXT_PUBLIC_* values are inlined at build time, so the client banner and the
 * statically rendered /privacy page see the same list.
 */
export interface ConsentGatedTool {
  /** As written in running text, e.g. "the Meta Pixel". */
  name: string;
  /** Company the data goes to. */
  vendor: string;
}

export const CONSENT_GATED_TOOLS: ConsentGatedTool[] = [
  process.env.NEXT_PUBLIC_GA4_MEASUREMENT_ID
    ? { name: "Google Analytics", vendor: "Google" }
    : null,
  process.env.NEXT_PUBLIC_POSTHOG_KEY
    ? { name: "PostHog", vendor: "PostHog" }
    : null,
  process.env.NEXT_PUBLIC_META_PIXEL_ID
    ? { name: "the Meta Pixel", vendor: "Meta" }
    : null,
].filter((tool): tool is ConsentGatedTool => tool !== null);

/** "A", "A and B", "A, B, and C" (US English list style). */
export function formatToolList(names: string[]): string {
  return new Intl.ListFormat("en-US", { type: "conjunction" }).format(names);
}
