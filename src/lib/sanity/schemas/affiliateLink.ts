import { defineType, defineField } from "sanity";

/**
 * One affiliate link on a toyReview.
 *
 * These are the fields the site reads (link.url and link.tag in the review
 * page, ReviewPickCard, ComparisonTable, ToyFinder and the cron routes). The
 * schema used to declare destinationUrl and affiliateTag, which no stored
 * document has and nothing reads.
 *
 * verifiedBy, verifiedAt and noExactListing record the owner's hand check of
 * the Amazon page (src/lib/affiliate/hand-verified.ts). A hand-verified link is
 * never fetched by the automated checkers.
 */
export const affiliateLink = defineType({
  name: "affiliateLink",
  title: "Affiliate Link",
  type: "object",
  fields: [
    defineField({
      name: "partnerId",
      title: "Partner ID",
      type: "string",
      description: "Affiliate partner identifier (e.g., amazon, brand-direct)",
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: "url",
      title: "URL",
      type: "url",
      description:
        "Clean product or search URL with no tracking tag, e.g. https://www.amazon.com/dp/{ASIN}",
      validation: (Rule) =>
        Rule.required()
          .uri({ scheme: ["https"] })
          .custom((value) =>
            typeof value === "string" && value.includes("tag=")
              ? "Store the clean link; BuyButton adds tag="
              : true
          ),
    }),
    defineField({
      name: "tag",
      title: "Tag",
      type: "string",
      description: "Associates tracking ID, appended by BuyButton",
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: "label",
      title: "Link Label",
      type: "string",
      description:
        "Optional. The site always shows the standard buy label (BUY_CTA_LABEL).",
    }),
    defineField({
      name: "verifiedBy",
      title: "Verified by",
      type: "string",
      description:
        "Person who opened the live product page and confirmed brand, model, variant and age label",
    }),
    defineField({
      name: "verifiedAt",
      title: "Verified at",
      type: "date",
      description: "Day the product page was checked by hand",
    }),
    defineField({
      name: "noExactListing",
      title: "No exact listing",
      type: "boolean",
      description:
        "No exact listing sold by the brand or Amazon: keep the search URL; the page shows a seller tip",
    }),
  ],
});
