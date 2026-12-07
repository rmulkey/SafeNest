import Link from "next/link";

export interface ListChip {
  href: string;
  label: string;
}

const CHIP =
  "tap-safe inline-flex items-center whitespace-nowrap rounded-full border px-3 py-1.5 text-sm font-medium";

/**
 * One row of chips to sibling pages (the other Christmas lists, the other gift
 * guides). The row scrolls sideways on a phone rather than wrapping into a
 * block. The current page is a span with aria-current, not a link to itself.
 * Labels come from stored titles; callers never type them.
 */
export function ListChips({
  ariaLabel,
  lead,
  currentHref,
  items,
}: {
  ariaLabel: string;
  lead: string;
  currentHref?: string;
  items: ListChip[];
}) {
  if (items.length === 0) return null;
  return (
    <nav aria-label={ariaLabel}>
      <p className="mb-2 text-sm font-medium text-foreground">{lead}</p>
      <ul className="flex gap-2 overflow-x-auto pb-1">
        {items.map((item) => (
          <li key={item.href} className="shrink-0">
            {item.href === currentHref ? (
              <span
                aria-current="page"
                className={`${CHIP} border-primary-300 bg-primary-50 text-primary-800`}
              >
                {item.label}
              </span>
            ) : (
              <Link
                href={item.href}
                className={`${CHIP} border-border bg-card text-foreground transition-colors hover:bg-muted`}
              >
                {item.label}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
