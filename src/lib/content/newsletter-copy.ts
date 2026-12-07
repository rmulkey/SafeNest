/**
 * Newsletter wording, in one place.
 *
 * No email is sent yet (no sending integration exists in src/ or scripts/);
 * change these when one does. Until then the copy says only what happens: the
 * address is stored on SafeNest's own list (prisma NewsletterSubscription, see
 * /privacy) and nothing is emailed. The old copy promised recall alerts, picks
 * and a checklist "in your inbox".
 *
 * A plain module, deliberately not "use client", because server pages import it.
 */
export const NEWSLETTER_HEADING = "Join the SafeNest email list";

export const NEWSLETTER_PITCH =
  "We don't send any emails yet. If you join, your address is kept on our own list and never shared.";

export const NEWSLETTER_SUCCESS =
  "You're on the list. We don't send emails yet, so nothing will arrive for now.";

export const NEWSLETTER_ALREADY =
  "You're already on the list — thanks for being here!";

export const NEWSLETTER_FINE_PRINT = "Email us anytime to be taken off the list.";

export const NEWSLETTER_CTA = "Join the list";
