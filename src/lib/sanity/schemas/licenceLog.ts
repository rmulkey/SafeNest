import { defineType, defineField, defineArrayMember } from "sanity";

/**
 * One permission or document a brand sent SafeNest (panel idea 6): who
 * granted it, the scope, the date, and where the letter is kept.
 *
 * Ids are `licences.<brand-slug>-<receivedAt>`. A dot in an id makes the
 * document readable only with a token
 * (https://www.sanity.io/docs/content-lake/ids), which matters because this
 * dataset is publicly readable. Never upload the letter or a certificate to
 * Sanity: asset files are public URLs. Keep them in the owners' own mail or
 * drive and record where in evidenceFile.
 *
 * Written by scripts/record-brand-response.mjs (this repo has no Studio
 * config). That script only records image permission from the brand itself
 * or its press or affiliate image library; there is deliberately no kind for
 * stock, AI-generated or illustrative images.
 */
export const licenceLog = defineType({
  name: "licenceLog",
  title: "Licence log",
  type: "document",
  validation: (Rule) =>
    Rule.custom((doc) =>
      doc && !doc.evidenceUrl && !doc.evidenceFile
        ? "Record evidenceUrl or evidenceFile (where the letter is kept)"
        : true
    ),
  fields: [
    defineField({
      name: "brand",
      title: "Brand",
      type: "string",
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: "grantedBy",
      title: "Granted by",
      type: "string",
      description:
        'Organisation and role, e.g. "Melissa & Doug, PR team"; no personal email or phone',
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: "receivedAt",
      title: "Received at",
      type: "date",
      validation: (Rule) => Rule.required(),
    }),
    defineField({
      name: "evidenceUrl",
      title: "Evidence link",
      type: "url",
      description: "Link to the letter or the brand's published terms",
    }),
    defineField({
      name: "evidenceFile",
      title: "Evidence file",
      type: "string",
      description: "Where the owners keep the letter or file",
    }),
    defineField({
      name: "imagePermission",
      title: "Image permission",
      type: "object",
      fields: [
        defineField({
          name: "kind",
          title: "Kind",
          type: "string",
          options: {
            list: [
              { title: "Written permission from the brand", value: "manufacturer-permission" },
              { title: "Brand press or affiliate image library", value: "press-library" },
            ],
          },
        }),
        defineField({ name: "scope", title: "Scope", type: "text" }),
        defineField({ name: "creditLine", title: "Credit line", type: "string" }),
        defineField({
          name: "coveredAssets",
          title: "Covered images",
          type: "array",
          of: [defineArrayMember({ type: "reference", to: [{ type: "sanity.imageAsset" }], weak: true })],
        }),
        defineField({
          name: "coveredReviews",
          title: "Covered reviews",
          type: "array",
          of: [defineArrayMember({ type: "reference", to: [{ type: "toyReview" }], weak: true })],
        }),
      ],
    }),
    defineField({
      name: "certificates",
      title: "Certificates",
      type: "array",
      of: [
        defineArrayMember({
          type: "object",
          fields: [
            defineField({
              name: "review",
              title: "Review",
              type: "reference",
              to: [{ type: "toyReview" }],
              weak: true,
            }),
            defineField({
              name: "document",
              title: "Document",
              type: "string",
              description: "e.g. Children's Product Certificate",
            }),
            defineField({
              name: "certifications",
              title: "Certifications named",
              type: "array",
              of: [defineArrayMember({ type: "string" })],
            }),
            defineField({
              name: "publishPermitted",
              title: "Publishing permitted",
              type: "boolean",
              initialValue: false,
              description:
                "true only with the brand's written permission to publish the document",
            }),
          ],
        }),
      ],
    }),
  ],
});
