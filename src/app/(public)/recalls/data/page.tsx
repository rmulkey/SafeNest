import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { cacheLife, cacheTag } from "next/cache";
import { sanityClient } from "@/lib/sanity/client";
import { recallDataReviewsQuery } from "@/lib/sanity/queries";
import { generateOpenGraphMeta } from "@/components/seo/OpenGraphMeta";
import { BreadcrumbSchema } from "@/components/seo/BreadcrumbSchema";
import { JsonLd } from "@/components/seo/JsonLd";
import { CONTACT_EMAIL, SITE_URL } from "@/lib/seo/site-config";
import { CPSC_ATTRIBUTION } from "@/lib/recalls/cpsc-client";
import { CHILD_KEYWORDS } from "@/lib/recalls/normalize";
import { HAZARD_CATEGORIES } from "@/lib/recalls/hazard-categories";
import { MAGNET_POST_SLUG } from "@/lib/content/after-unwrapping";
import {
  ReviewRecallLines,
  type RecallLineReview,
} from "@/components/recalls/ReviewRecallLines";
import {
  CHART_FILENAME,
  CHART_PATH,
  CSV_FILENAME,
  CSV_PATH,
  DATA_LICENSE,
  DATA_PAGE_PATH,
  DATA_PAGE_TITLE,
  categoryCounts,
  countInRange,
  flaggedRows,
  monthLabel,
  monthlyCounts,
  multiHazardCount,
  noticeClassification,
  noticeRows,
  noticeScope,
  noticeSnapshot,
  storedHazardDifferences,
  titleHazardMismatchCount,
} from "@/lib/recalls/notice-data";

/**
 * /recalls/data: monthly counts and hazard types for the CPSC recall notices
 * our sync stored (expert panel idea 8).
 *
 * Everything here is computed from the committed snapshot and its hand
 * classification (src/lib/recalls/notice-data.ts), so the numbers press and
 * PTA newsletters quote do not move between monthly editions. CPSC titles are
 * quoted verbatim; the hazard field is never shown, because CPSC's own API
 * carries another notice's hazard text on some records. No embed code is
 * offered: the downloads are the CSV and the chart image.
 */

// U.S. PIRG Education Fund, fetched 2026-12-08 (UTC). Quoted only as fetched.
const PIRG_REPORT_URL = "https://pirg.org/edfund/resources/trouble-in-toyland-2026/";
const PIRG_FETCHED = "2026-12-08";
const PIRG_RECALLS_QUOTE = "110 toy recalls from Nov. 1, 2025 through Oct. 31, 2026";
const PIRG_WARNINGS_QUOTE =
  "the CPSC issued 20 warnings from Nov. 1, 2025 through Oct. 31, 2026 when companies did not agree to recalls";
const PIRG_WINDOW_END = "2026-10-31";
const USC_105_URL = "https://www.law.cornell.edu/uscode/text/17/105";

const scope = noticeScope();
const DESCRIPTION = `Monthly counts and hazard types for the ${scope.count} CPSC recall notices our sync stored, ${scope.first} to ${scope.last}, with a link to every notice and a CSV.`;
const PAGE_URL = `${SITE_URL}${DATA_PAGE_PATH}`;

export const metadata: Metadata = {
  // No " | SafeNest Toys" suffix: with it the title runs past 60 characters.
  title: DATA_PAGE_TITLE,
  description: DESCRIPTION,
  ...generateOpenGraphMeta({ title: DATA_PAGE_TITLE, description: DESCRIPTION, url: PAGE_URL }),
};

/** "2025-12-11" -> "December 11, 2025" (UTC, so the date never shifts). */
function longDate(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

function DateText({ iso }: { iso: string }) {
  return <time dateTime={iso.slice(0, 10)}>{longDate(iso)}</time>;
}

const LINK = "font-medium text-primary-700 underline underline-offset-4 hover:text-primary-900";
const H2 = "mt-12 mb-4 text-2xl font-semibold tracking-tight text-foreground scroll-mt-24";
const TH = "border-b border-border px-3 py-2 text-left font-semibold text-foreground";
const TD = "border-b border-border px-3 py-2 align-top";

interface ReviewsOnFile {
  reviews: RecallLineReview[] | null;
  magnetPostTitle: string | null;
}

export default async function RecallDataPage() {
  "use cache";
  cacheLife("days");
  cacheTag("recall-data");

  const snapshot = noticeSnapshot();
  const months = monthlyCounts();
  const categories = categoryCounts();
  const rows = noticeRows();
  const flagged = flaggedRows();
  const multi = multiHazardCount();
  const mismatch = titleHazardMismatchCount();
  const spacing = storedHazardDifferences();
  const noHazardText = snapshot.notices.filter((n) => {
    const text = n.cpscHazards.join(" ").trim();
    return n.cpscTitle !== null && (text === "" || /^none reported\.?$/i.test(text));
  }).length;
  const inPirgWindow = countInRange(scope.first, PIRG_WINDOW_END);
  const numbers = snapshot.notices.map((n) => n.recallNumber);
  const affected = [...new Set(snapshot.notices.flatMap((n) => n.affectedReviews ?? []))];
  const onFile = await sanityClient.fetch<ReviewsOnFile>(recallDataReviewsQuery, {
    numbers,
    affected,
    magnetSlug: MAGNET_POST_SLUG,
  });
  const reviewsOnFile = onFile?.reviews ?? [];
  const peakCount = Math.max(...months.map((m) => m.count));
  const firstMonth = months[0];
  const lastMonth = months[months.length - 1];

  const dataset = {
    "@context": "https://schema.org",
    "@type": "Dataset",
    name: DATA_PAGE_TITLE,
    description: DESCRIPTION,
    url: PAGE_URL,
    license: DATA_LICENSE.url,
    creator: { "@type": "Organization", name: "SafeNest Toys", url: SITE_URL },
    temporalCoverage: `${scope.first}/${scope.last}`,
    isBasedOn: scope.cpscApi,
    dateModified: scope.exportedAt,
    distribution: [
      {
        "@type": "DataDownload",
        encodingFormat: "text/csv",
        contentUrl: `${SITE_URL}${CSV_PATH}`,
      },
    ],
  };

  // break-words: the API and report URLs in the text are long unbroken strings
  // that pushed the page wider than a 390 px screen.
  return (
    <div className="mx-auto max-w-4xl break-words px-4 py-12">
      <BreadcrumbSchema
        items={[
          { name: "Home", url: SITE_URL },
          { name: "Recall Alerts", url: `${SITE_URL}/recalls` },
          { name: DATA_PAGE_TITLE, url: PAGE_URL },
        ]}
      />
      <JsonLd data={dataset} />

      <p className="mb-3 text-sm">
        <Link href="/recalls" className={LINK}>
          Recall alerts
        </Link>
      </p>
      <h1 className="mb-4 text-3xl font-bold tracking-tight text-foreground">{DATA_PAGE_TITLE}</h1>
      <p data-scope-line className="mb-4 text-lg text-foreground/80">
        CPSC recall notices our sync stored, <DateText iso={scope.first} /> to{" "}
        <DateText iso={scope.last} />: {scope.count} notices. Data exported{" "}
        <DateText iso={scope.exportedAt} />. These are not official totals.
      </p>
      <p className="text-foreground/80">
        We are two parents who run this site. These are the recall notices the
        site keeps for its{" "}
        <Link href="/recalls" className={LINK}>
          recall alerts
        </Link>
        , counted by month and by the hazard each notice names. Every notice
        links to its page on cpsc.gov.
      </p>

      <section aria-labelledby="downloads">
        <h2 id="downloads" className={H2}>
          Downloads
        </h2>
        <ul className="ml-5 list-disc space-y-2 text-foreground/80">
          <li>
            <a href={CSV_PATH} download={CSV_FILENAME} className={LINK}>
              Every notice as CSV
            </a>{" "}
            ({scope.count}{" "}
            rows: recall number, date, CPSC title, notice link, hazard
            category, flags)
          </li>
          <li>
            <a href={CHART_PATH} download={CHART_FILENAME} className={LINK}>
              Monthly chart as PNG
            </a>{" "}
            (1200 × 675)
          </li>
        </ul>
        <p className="mt-4 text-sm text-muted-foreground">
          The chart, the CSV and our hazard classification are licensed under{" "}
          <a href={DATA_LICENSE.url} className={LINK} rel="license noopener" target="_blank">
            {DATA_LICENSE.name}
          </a>
          . You may reuse them if you credit {DATA_LICENSE.credit}{" "}
          in text. We offer no embed code. The CPSC titles and notice links are U.S.
          government works, which are not subject to copyright (
          <a href={USC_105_URL} className={LINK} rel="noopener" target="_blank">
            17 U.S.C. § 105
          </a>
          ); they are quoted from CPSC unedited.
        </p>
      </section>

      <section aria-labelledby="notices-by-month">
        <h2 id="notices-by-month" className={H2}>
          Notices by month
        </h2>
        <Image
          src={CHART_PATH}
          width={1200}
          height={675}
          unoptimized
          className="h-auto w-full rounded-lg border border-border"
          alt={`Bar chart of CPSC recall notices our sync stored per month, ${monthLabel(firstMonth.month)} to ${monthLabel(lastMonth.month)}. The highest month has ${peakCount} notices. The first and last months are partial. Every value is in the table below.`}
        />
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="mb-2 text-left text-muted-foreground">
              Notices by CPSC recall date. Total {scope.count}.
            </caption>
            <thead>
              <tr>
                <th scope="col" className={TH}>
                  Month
                </th>
                <th scope="col" className={`${TH} text-right`}>
                  Notices
                </th>
                <th scope="col" className={TH}>
                  Coverage
                </th>
              </tr>
            </thead>
            <tbody>
              {months.map((m) => (
                <tr key={m.month}>
                  <th scope="row" className={`${TD} text-left font-normal`}>
                    {monthLabel(m.month)}
                  </th>
                  <td className={`${TD} text-right tabular-nums`}>{m.count}</td>
                  <td className={`${TD} text-muted-foreground`}>
                    {m.partial ? `Partial month (${m.partial})` : "Whole month"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="notices-by-hazard">
        <h2 id="notices-by-hazard" className={H2}>
          Notices by hazard
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="mb-2 text-left text-muted-foreground">
              Each notice counts once in the first column, by the first hazard
              its CPSC title names.
            </caption>
            <thead>
              <tr>
                <th scope="col" className={TH}>
                  Hazard
                </th>
                <th scope="col" className={`${TH} text-right`}>
                  First-named hazard
                </th>
                <th scope="col" className={`${TH} text-right`}>
                  Named anywhere in the title
                </th>
              </tr>
            </thead>
            <tbody>
              {categories.map((c) => (
                <tr key={c.id}>
                  <th scope="row" className={`${TD} text-left font-normal`}>
                    {c.label}
                  </th>
                  <td className={`${TD} text-right tabular-nums`}>{c.count}</td>
                  <td className={`${TD} text-right tabular-nums`}>{c.namedCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-4 text-foreground/80">
          {multi} of the {scope.count}{" "}
          notices name more than one hazard, such
          as a dresser&apos;s tip-over and entrapment hazards. The second column
          counts each of those hazards; the first counts only the one named
          first. {flagged.length}{" "}
          notices are flagged for a second check,
          because CPSC&apos;s record is inconsistent or the hazard fits no
          category well:
        </p>
        <ul className="mt-3 ml-5 list-disc space-y-3 text-sm text-foreground/80">
          {flagged.map((r) => (
            <li key={r.recallNumber}>
              <span data-quote-source="cpsc">
                <a href={r.cpscUrl ?? undefined} className={LINK} rel="noopener" target="_blank">
                  {r.cpscTitle}
                </a>
              </span>{" "}
              ({r.recallNumber}). Counted as {r.primaryLabel.toLowerCase()}.{" "}
              {r.flagReason}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="method">
        <h2 id="method" className={H2}>
          Method
        </h2>
        <div className="space-y-4 text-foreground/80">
          <p>
            <strong className="font-semibold text-foreground">Which notices.</strong>{" "}
            The site&apos;s recall sync copies notices from CPSC&apos;s public
            recall API ({scope.cpscApi}) every night. It keeps a notice when its
            title, description, product names or hazard text contains one of
            these words: {CHILD_KEYWORDS.join(", ")}. For the same recall dates,
            the API returned {scope.cpscNoticesInWindow} notices; the sync kept{" "}
            {scope.count}. The filter is broad: it keeps adult products whose
            notice mentions children, such as medicine and hair-serum bottles
            without child-resistant packaging, and children&apos;s products that
            are not toys, such as dressers, bath seats and sleepwear.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Months.</strong>{" "}
            Each notice is counted in the month of the recall date CPSC gives
            it. The data starts on <DateText iso={scope.first} />, the earliest
            notice the sync stored, and ends on <DateText iso={scope.last} />,
            the latest one at export, so the first and last months are partial.
            Notices CPSC publishes after the export appear in the next monthly
            edition.
          </p>
          <p>
            <strong className="font-semibold text-foreground">Hazards.</strong>{" "}
            {noticeClassification().method}
          </p>
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[minmax(0,14rem)_1fr]">
            {HAZARD_CATEGORIES.map((c) => (
              <div key={c.id} className="contents">
                <dt className="font-medium text-foreground">{c.label}</dt>
                <dd>{c.definition}</dd>
              </div>
            ))}
          </dl>
          <p>
            <strong className="font-semibold text-foreground">
              Errors in CPSC&apos;s own records.
            </strong>{" "}
            On {mismatch}{" "}
            notices, CPSC&apos;s title and hazard text describe
            different products, for example a teething-toy notice whose hazard
            text is a hair-serum warning. On {noHazardText}{" "}
            more, the hazard
            text is missing or reads only &quot;None reported.&quot; All of them
            are flagged above, and this page quotes CPSC&apos;s titles, never
            the hazard text. {spacing.total}{" "}
            hazard texts stored by our sync
            differ from CPSC&apos;s current text
            {spacing.whitespaceOnly === spacing.total ? " only in spacing" : ""}.
          </p>
        </div>
      </section>

      <section aria-labelledby="pirg">
        <h2 id="pirg" className={H2}>
          Why these numbers differ from PIRG&apos;s Trouble in Toyland 2026
        </h2>
        <div className="space-y-4 text-foreground/80">
          <p>
            U.S. PIRG Education Fund&apos;s{" "}
            <a href={PIRG_REPORT_URL} className={LINK} rel="noopener" target="_blank">
              Trouble in Toyland 2026
            </a>{" "}
            reports {`"${PIRG_RECALLS_QUOTE}."`}{" "}
            For the part of that window our data covers, <DateText iso={scope.first} /> to{" "}
            <DateText iso={PIRG_WINDOW_END} />, our sync stored {inPirgWindow}{" "}
            notices. The two numbers count different things:
          </p>
          <ul className="ml-5 list-disc space-y-2">
            <li>
              Different window. PIRG&apos;s runs from November 1, 2025 to
              October 31, 2026. Ours runs from <DateText iso={scope.first} /> to{" "}
              <DateText iso={scope.last} />.
            </li>
            <li>
              Different filter. PIRG counts toy recalls. Our filter keeps any
              notice whose text mentions children, so it also counts nursery
              products, children&apos;s clothing and furniture, and adult
              products in packaging that is not child-resistant.
            </li>
            <li>
              Warnings. PIRG also reports that {`"${PIRG_WARNINGS_QUOTE}."`}{" "}
              Those warnings are not recall notices, and our sync does not store
              them.
            </li>
          </ul>
          <p className="text-sm text-muted-foreground">
            PIRG figures quoted from {PIRG_REPORT_URL}, fetched{" "}
            <DateText iso={PIRG_FETCHED} />.
          </p>
        </div>
      </section>

      <section aria-labelledby="toys-we-review">
        <h2 id="toys-we-review" className={H2}>
          Notices and the toys we review
        </h2>
        {reviewsOnFile.length > 0 ? (
          <>
            <p className="text-foreground/80">
              These reviewed toys have a recall on file. Each line is the
              review&apos;s own dated recall line:
            </p>
            <ReviewRecallLines reviews={reviewsOnFile} />
          </>
        ) : (
          <p className="text-foreground/80">
            No toy reviewed here is on record as matching one of these notices.
            Our nightly match flags possible matches for a person to check, and
            none has been confirmed. Each review shows its own dated recall
            line.
            {onFile?.magnetPostTitle && (
              <>
                {" "}
                For magnet toys, see{" "}
                <Link href={`/blog/${MAGNET_POST_SLUG}`} className={LINK}>
                  {onFile.magnetPostTitle}
                </Link>
                .
              </>
            )}
          </p>
        )}
      </section>

      <section aria-labelledby="every-notice">
        <h2 id="every-notice" className={H2}>
          Every notice
        </h2>
        <p className="mb-4 text-sm text-muted-foreground">
          {scope.count}{" "}
          notices, newest first. Titles are CPSC&apos;s, unedited,
          and link to the notice on cpsc.gov.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr>
                <th scope="col" className={TH}>
                  Date
                </th>
                <th scope="col" className={TH}>
                  Recall number
                </th>
                <th scope="col" className={TH}>
                  CPSC notice title
                </th>
                <th scope="col" className={TH}>
                  First-named hazard
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.recallNumber} data-notice={r.recallNumber}>
                  <td className={`${TD} whitespace-nowrap tabular-nums`}>{r.recallDate}</td>
                  <td className={`${TD} tabular-nums`}>{r.recallNumber}</td>
                  <td className={TD}>
                    <span data-quote-source="cpsc">
                      <a href={r.cpscUrl ?? undefined} className={LINK} rel="noopener" target="_blank">
                        {r.cpscTitle}
                      </a>
                    </span>
                  </td>
                  <td className={TD}>
                    {r.primaryLabel}
                    {r.flagged && (
                      <span className="mt-1 block text-xs text-muted-foreground">
                        Flagged for a second check
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="sources">
        <h2 id="sources" className={H2}>
          Sources and attribution
        </h2>
        <ul className="ml-5 list-disc space-y-2 text-sm text-foreground/80">
          <li>
            Recall notices: {CPSC_ATTRIBUTION}, recall API {scope.cpscApi},
            read <DateText iso={scope.cpscFetchedAt} />. Titles and links are
            quoted verbatim.
          </li>
          <li>
            Hazard classification: SafeNest Toys, edition {snapshot.edition},
            classified <DateText iso={scope.classifiedAt} />, licensed{" "}
            {DATA_LICENSE.name}.
          </li>
          <li>
            Trouble in Toyland 2026: U.S. PIRG Education Fund, {PIRG_REPORT_URL},
            fetched <DateText iso={PIRG_FETCHED} />.
          </li>
          <li>
            Corrections: email{" "}
            <a href={`mailto:${CONTACT_EMAIL}`} className={LINK}>
              {CONTACT_EMAIL}
            </a>{" "}
            with the recall number.
          </li>
        </ul>
      </section>
    </div>
  );
}
