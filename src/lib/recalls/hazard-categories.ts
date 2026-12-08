/**
 * The hazard categories the /recalls/data page classifies CPSC notices into
 * (expert panel idea 8).
 *
 * This list was fixed before any notice was classified, and no category is
 * added afterwards: a category invented to fit a notice would make the counts
 * depend on the order notices were read. A notice that fits none goes to
 * `other` and is flagged for a second check.
 *
 * The classification itself lives beside each snapshot
 * (src/data/cpsc-notices/<edition>.classification.json). Every row is decided
 * by reading that notice's CPSC title and hazard text; a keyword count is never
 * the classification.
 */
export interface HazardCategory {
  id: HazardCategoryId;
  label: string;
  definition: string;
}

export type HazardCategoryId =
  | "choking"
  | "magnet-ingestion"
  | "battery-ingestion"
  | "poisoning"
  | "chemical"
  | "suffocation"
  | "strangulation"
  | "entrapment"
  | "fall"
  | "tip-over"
  | "drowning"
  | "fire-burn"
  | "laceration"
  | "electrical-shock"
  | "injury-other"
  | "other";

export const HAZARD_CATEGORIES: readonly HazardCategory[] = [
  {
    id: "choking",
    label: "Choking (small parts)",
    definition:
      "Small parts, detachable pieces, small balls or teether strings a child can choke on.",
  },
  {
    id: "magnet-ingestion",
    label: "Magnet ingestion",
    definition: "Loose or detachable high-powered magnets a child can swallow.",
  },
  {
    id: "battery-ingestion",
    label: "Button or coin battery ingestion",
    definition:
      "Button cell or coin batteries a child can reach and swallow, including battery packaging that is not child-resistant.",
  },
  {
    id: "poisoning",
    label: "Poisoning (including child-resistant packaging)",
    definition:
      "Swallowing a product's contents, chiefly packaging that is not child-resistant as the Poison Prevention Packaging Act requires.",
  },
  {
    id: "chemical",
    label: "Chemical content (lead, phthalates and other limits)",
    definition:
      "A banned or limited substance in the product itself, such as lead, phthalates, asbestos or other hazardous substances.",
  },
  {
    id: "suffocation",
    label: "Suffocation",
    definition:
      "Obstructed breathing, including infant sleep products, nursing pillows, support cushions and crib bumpers.",
  },
  {
    id: "strangulation",
    label: "Strangulation",
    definition: "Cords, drawstrings, straps or loops that can wrap around a child's neck.",
  },
  {
    id: "entrapment",
    label: "Entrapment",
    definition: "A child's head, neck, torso or limb caught in an opening or gap.",
  },
  {
    id: "fall",
    label: "Fall",
    definition: "A child falling from or out of a product, or a product failing while in use.",
  },
  {
    id: "tip-over",
    label: "Tip-over",
    definition: "Furniture or another product tipping over onto a child.",
  },
  {
    id: "drowning",
    label: "Drowning",
    definition: "Drowning, including infant bath seats and access to pools.",
  },
  {
    id: "fire-burn",
    label: "Fire and burns",
    definition: "Fire, burns, overheating, flame jetting or flammability, including children's sleepwear.",
  },
  {
    id: "laceration",
    label: "Laceration",
    definition: "Cuts from sharp edges or points.",
  },
  {
    id: "electrical-shock",
    label: "Electric shock",
    definition: "Electric shock or electrocution.",
  },
  {
    id: "injury-other",
    label: "Other injury (crash, head injury, impact)",
    definition:
      "Crash, head injury, impact, impalement and other mechanical injury not listed above.",
  },
  {
    id: "other",
    label: "Other",
    definition: "A hazard none of the categories above describes. Every such notice is flagged.",
  },
];

const IDS = new Set<string>(HAZARD_CATEGORIES.map((c) => c.id));

export function isHazardCategoryId(id: string): id is HazardCategoryId {
  return IDS.has(id);
}

export function hazardCategoryLabel(id: string): string {
  return HAZARD_CATEGORIES.find((c) => c.id === id)?.label ?? id;
}
