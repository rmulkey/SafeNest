import { BookOpen, Hand, LayoutGrid, Shapes, Sun, type LucideIcon } from "lucide-react";

/**
 * The photo-free product card switch (expert panel idea 6, item 4).
 *
 * OFF in production. It is on only when NEXT_PUBLIC_PHOTO_FREE_CARDS is exactly
 * "on" at build time; the variable is set nowhere (not in .env.local, not on
 * Vercel). Switching it on is an owner decision, and the panel's UI specialist
 * judges that removing photos probably costs clicks.
 *
 * The switch removes no image. It changes which card the /reviews index
 * renders; every asset stays in Sanity and on every other page.
 */
export function photoFreeSwitchOn(value: string | undefined): boolean {
  return value === "on";
}

// A direct `process.env.NEXT_PUBLIC_…` reference so Next inlines the value at
// build time (a dynamic lookup would not be inlined).
export const PHOTO_FREE_CARDS = photoFreeSwitchOn(process.env.NEXT_PUBLIC_PHOTO_FREE_CARDS);

/**
 * A generic glyph for the review's category. These are abstract symbols chosen
 * so that none of them depicts a toy, let alone the product itself.
 */
export function categoryIcon(slug?: string | null): LucideIcon {
  switch (slug) {
    case "educational-toys":
      return BookOpen;
    case "sensory-toys":
      return Hand;
    case "building-toys":
      return Shapes;
    case "outdoor-toys":
      return Sun;
    default:
      return LayoutGrid;
  }
}
