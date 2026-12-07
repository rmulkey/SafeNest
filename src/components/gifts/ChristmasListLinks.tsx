import { Fragment } from "react";
import Link from "next/link";
import { getGiftGuideBySlug } from "@/lib/seo/gift-guides";
import { numberWord } from "@/lib/content/number-words";
import {
  CHRISTMAS_LISTS_YEAR,
  shortListLabel,
  type ChristmasListAgeGroup,
  type ChristmasListLink,
} from "@/lib/seo/christmas-lists";

/**
 * Links to the Christmas lists from the gift guides, the /gift-guides hub and
 * the home page's gift strip. Pure: callers pass lists already filtered by
 * christmasListsForGiftGuide / christmasListsByAge, which return nothing out of
 * season, so every one of these renders nothing after the window closes. Link
 * text is the stored title, or its "N-Year-Old Boys" part where space is short.
 */

const LINK_CLASSES =
  "font-medium text-primary-700 underline underline-offset-4 hover:text-primary-900";

function agesPhrase(lists: ChristmasListLink[]): string {
  const ages = [...new Set(lists.map((l) => l.ageYears))];
  if (ages.length === 1) return "this age";
  return `ages ${ages.slice(0, -1).join(", ")} and ${ages[ages.length - 1]}`;
}

function Separated({ items }: { items: { href: string; label: string }[] }) {
  return (
    <>
      {items.map((item, i) => (
        <Fragment key={item.href}>
          {i > 0 && (
            <>
              {" "}
              <span aria-hidden="true">·</span>{" "}
            </>
          )}
          <Link href={item.href} className={LINK_CLASSES}>
            {item.label}
          </Link>
        </Fragment>
      ))}
    </>
  );
}

/** "Christmas lists for this age: …" on an age gift guide. */
export function ChristmasListsLine({
  lists,
  className = "",
}: {
  lists: ChristmasListLink[];
  className?: string;
}) {
  if (lists.length === 0) return null;
  return (
    <p data-christmas-lists className={`text-sm text-muted-foreground ${className}`}>
      {`Christmas lists for ${agesPhrase(lists)}:`}{" "}
      <Separated items={lists.map((l) => ({ href: `/blog/${l.slug}`, label: l.title }))} />
    </p>
  );
}

function groupLabel(group: ChristmasListAgeGroup): string {
  const n = group.lists.length;
  const counts = new Set(group.lists.map((l) => l.pickCount));
  const [count] = [...counts];
  if (counts.size === 1 && typeof count === "number" && count > 0) {
    return `Age ${group.ageYears}: ${numberWord(n)} ${n === 1 ? "list" : "lists"} of ${numberWord(count)}`;
  }
  return `Age ${group.ageYears}`;
}

/** "Christmas 2026 lists by age" on /gift-guides. */
export function ChristmasListsByAge({ groups }: { groups: ChristmasListAgeGroup[] }) {
  if (groups.length === 0) return null;
  return (
    <section
      aria-labelledby="christmas-lists-heading"
      data-christmas-lists
      className="mb-10 rounded-2xl border border-border bg-card p-6"
    >
      <h2 id="christmas-lists-heading" className="text-xl font-semibold text-foreground">
        {`Christmas ${CHRISTMAS_LISTS_YEAR} lists by age`}
      </h2>
      <ul className="mt-4 grid gap-4 sm:grid-cols-2">
        {groups.map((group) => {
          const guide = getGiftGuideBySlug(group.giftGuideSlug);
          return (
            <li key={group.ageYears} className="text-sm text-muted-foreground">
              <p className="font-semibold text-foreground">{groupLabel(group)}</p>
              <ul className="mt-1 space-y-1">
                {group.lists.map((list) => (
                  <li key={list.slug}>
                    <Link href={`/blog/${list.slug}`} className={LINK_CLASSES}>
                      {list.title}
                    </Link>
                  </li>
                ))}
              </ul>
              {guide && (
                <p className="mt-1">
                  Gift guide:{" "}
                  <Link href={`/gift-guides/${guide.slug}`} className={LINK_CLASSES}>
                    {guide.title}
                  </Link>
                </p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** "Christmas lists: 3-Year-Old Boys · 3-Year-Old Girls" under a home-strip card. */
export function StripListLinks({ lists }: { lists: ChristmasListLink[] }) {
  if (lists.length === 0) return null;
  return (
    <div data-christmas-lists className="text-center text-xs text-muted-foreground">
      <p>Christmas lists:</p>
      <ul className="mt-1 flex flex-wrap justify-center gap-x-3 gap-y-1.5">
        {lists.map((l) => (
          <li key={l.slug}>
            <Link href={`/blog/${l.slug}`} className={`tap-safe ${LINK_CLASSES}`}>
              {shortListLabel(l.title)}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
