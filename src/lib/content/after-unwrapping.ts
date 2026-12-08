/**
 * The "After unwrapping" check on magnet-toy reviews (expert panel idea 8).
 *
 * The nine reviews are listed by id, verified in Sanity on 2026-12-07. Stored
 * fields cannot pick them out: the Magna-Tiles travel set has no magnet
 * material recorded, and the BRIO train sets mention magnetic couplings.
 */
export const MAGNET_TOY_REVIEW_IDS: readonly string[] = [
  "review-magna-tiles-100",
  "review-magna-tiles-stardust",
  "review-magna-tiles-travel-set-55",
  "review-melissa-and-doug-magnetic-wooden-puzzle-game-set",
  "review-melissa-and-doug-my-first-daily-magnetic-calendar",
  "review-picassotiles-100pc-magnet-tiles",
  "review-picassotiles-race-track",
  "review-tegu-14-piece",
  "review-tegu-sunset-24",
];

/** What to do once the box is open. Practical steps, no claim about the toy. */
export const AFTER_UNWRAPPING_MAGNET_CHECK: readonly string[] = [
  "Look for cracked tiles or pieces.",
  "Take any damaged piece out of play.",
  "Keep the packaging with the model number on it.",
];

export const MAGNET_POST_SLUG = "button-batteries-and-magnets-toy-safety";

export function isMagnetToyReview(reviewId: string): boolean {
  return MAGNET_TOY_REVIEW_IDS.includes(reviewId);
}
