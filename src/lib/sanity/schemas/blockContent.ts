import { defineType, defineArrayMember } from "sanity";

export const blockContent = defineType({
  name: "blockContent",
  title: "Block Content",
  type: "array",
  of: [
    defineArrayMember({
      type: "block",
      styles: [
        { title: "Normal", value: "normal" },
        { title: "H2", value: "h2" },
        { title: "H3", value: "h3" },
        { title: "H4", value: "h4" },
        { title: "Quote", value: "blockquote" },
      ],
      lists: [
        { title: "Bullet", value: "bullet" },
        { title: "Numbered", value: "number" },
      ],
      marks: {
        decorators: [
          { title: "Strong", value: "strong" },
          { title: "Emphasis", value: "em" },
          { title: "Underline", value: "underline" },
        ],
        annotations: [
          {
            name: "link",
            type: "object",
            title: "External Link",
            fields: [
              {
                name: "href",
                type: "url",
                title: "URL",
              },
            ],
          },
          {
            name: "internalLink",
            type: "object",
            title: "Internal Link",
            fields: [
              {
                name: "reference",
                type: "reference",
                to: [
                  { type: "toyReview" },
                  { type: "buyingGuide" },
                  { type: "safetyArticle" },
                  { type: "ageBasedGuide" },
                ],
              },
            ],
          },
        ],
      },
    }),
    defineArrayMember({
      type: "image",
      options: { hotspot: true },
      fields: [
        {
          name: "alt",
          type: "string",
          title: "Alternative Text",
          validation: (Rule) => Rule.required(),
        },
        {
          name: "caption",
          type: "string",
          title: "Caption",
        },
      ],
    }),
    // A product pick rendered as a card with its own buy button, so a list post
    // can put the buy path beside each pick. The affiliate URL comes from the
    // referenced review and renders through BuyButton (rel="nofollow
    // sponsored"); it never goes in a link mark, which renders without it.
    defineArrayMember({
      name: "reviewPick",
      title: "Review pick",
      type: "object",
      fields: [
        {
          name: "review",
          title: "Review",
          type: "reference",
          to: [{ type: "toyReview" }],
          validation: (Rule) => Rule.required(),
        },
      ],
      preview: { select: { title: "review.productName" } },
    }),
    // Marks where the "at a glance" summary of the post's review picks renders.
    // The summary is built from the picks themselves, so this block holds no
    // content; the note is for editors only.
    defineArrayMember({
      name: "picksAtAGlance",
      title: "Picks at a glance",
      type: "object",
      fields: [{ name: "note", type: "string", title: "Editor note (not shown)" }],
      preview: { prepare: () => ({ title: "Picks at a glance" }) },
    }),
    // A list of reviewed toys, each with its dated recall line. The sentence
    // is rendered from the review's stored recall state by code
    // (ReviewRecallLines), so no recall sentence is ever typed into an article.
    defineArrayMember({
      name: "reviewRecallLines",
      title: "Recall lines for reviewed toys",
      type: "object",
      fields: [
        {
          name: "reviews",
          title: "Reviews",
          type: "array",
          of: [{ type: "reference", to: [{ type: "toyReview" }] }],
          validation: (Rule) => Rule.min(1),
        },
      ],
      preview: { prepare: () => ({ title: "Recall lines for reviewed toys" }) },
    }),
  ],
});
