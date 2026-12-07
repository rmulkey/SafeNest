import { AffiliateDisclosure } from "@/components/affiliate/AffiliateDisclosure";
import { BuyButton } from "@/components/affiliate/BuyButton";
import { Fragment } from "react";
import { sellerTip, type StoredAffiliateLink } from "@/lib/affiliate/hand-verified";

interface ReviewBuyBoxProps {
  productName: string;
  productId: string;
  links: (StoredAffiliateLink & { tag: string })[];
  /** For the seller tip under a button whose link has no exact listing. */
  brand?: string | null;
  /** The page's recall sentence, the same one the evidence section prints. */
  recallLine: string;
  /** From `editorialScoreSummary`. */
  scoreLine: string;
  /** From `manufacturerAgeLabel`; omitted when the review has no age range. */
  ageLine?: string;
}

/**
 * The review hero's buy box: what a parent needs before clicking out, in one
 * vertical stack. The affiliate disclosure sits directly before the first buy
 * button (scripts/audit-disclosure-placement.py), so the buttons come last.
 */
export function ReviewBuyBox({
  productName,
  productId,
  links,
  brand,
  recallLine,
  scoreLine,
  ageLine,
}: ReviewBuyBoxProps) {
  return (
    <div data-buy-box className="rounded-xl border border-border bg-accent-50/50 p-4">
      <p className="text-sm font-medium text-foreground">{productName}</p>
      <ul className="mt-2 space-y-1 text-sm text-foreground">
        <li data-buy-box-line>{recallLine}</li>
        <li data-buy-box-line>{scoreLine}</li>
        {ageLine && <li data-buy-box-line>{ageLine}</li>}
      </ul>
      <AffiliateDisclosure className="mt-3" />
      <div className="mt-3 flex flex-wrap gap-3">
        {links.map((link, i) => {
          const tip = sellerTip(link, brand);
          return (
            <Fragment key={i}>
              <BuyButton
                url={link.url}
                tag={link.tag}
                size="lg"
                productId={productId}
              />
              {tip && <p className="text-xs text-muted-foreground sm:max-w-48">{tip}</p>}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}
