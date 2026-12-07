import { NextRequest, NextResponse } from "next/server";
import { cacheLife } from "next/cache";
import { sanityClient } from "@/lib/sanity/client";
import {
  searchablePagesQuery,
  searchableToyReviewsQuery,
} from "@/lib/sanity/queries";
import {
  filterPages,
  filterReviews,
  SEARCH_RESULT_LIMIT,
  type SearchablePage,
  type SearchableReview,
} from "@/lib/search/filter";
import { staticSearchPages } from "@/lib/search/static-pages";

/**
 * GET /api/search?q=<term>
 *
 * Global client-side search. Returns `results` (toy reviews matched by name,
 * category and age) and `pages` (gift guides, best-toys age pages, buying
 * guides, blog posts and a recalls shortcut), both from cached catalogs.
 *
 * Resilient by design: any failure returns `{ results: [], pages: [] }` with a
 * 200 so the search UI degrades gracefully instead of surfacing an error.
 */

/**
 * Fetches the searchable review catalog. Wrapped in `use cache` (extracted to a
 * helper, since `use cache` cannot live directly in a Route Handler body) so the
 * full catalog is fetched once and reused across search requests.
 */
async function getSearchableReviews(): Promise<SearchableReview[]> {
  "use cache";
  cacheLife("hours");

  const reviews = await sanityClient.fetch<SearchableReview[]>(
    searchableToyReviewsQuery
  );
  return reviews ?? [];
}

interface SlugTitle {
  title: string | null;
  slug: string | null;
}

/** Every page the search can return besides reviews. Cached like the reviews. */
async function getSearchablePages(): Promise<SearchablePage[]> {
  "use cache";
  cacheLife("hours");

  const data = await sanityClient.fetch<{
    guides: SlugTitle[] | null;
    posts: SlugTitle[] | null;
  }>(searchablePagesQuery);
  const usable = (rows: SlugTitle[] | null | undefined) =>
    (rows ?? []).filter(
      (r): r is { title: string; slug: string } => Boolean(r.title && r.slug)
    );
  return [
    ...staticSearchPages(),
    ...usable(data?.guides).map(
      (g): SearchablePage => ({
        kind: "Buying guide",
        title: g.title,
        href: `/guides/${g.slug}`,
      })
    ),
    ...usable(data?.posts).map(
      (p): SearchablePage => ({
        kind: "Article",
        title: p.title,
        href: `/blog/${p.slug}`,
      })
    ),
  ];
}

export async function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams.get("q") ?? "";

  try {
    const [reviews, pages] = await Promise.all([
      getSearchableReviews(),
      getSearchablePages(),
    ]);
    const results = filterReviews(reviews, query, SEARCH_RESULT_LIMIT);
    return NextResponse.json({ results, pages: filterPages(pages, query) });
  } catch (error) {
    console.error(
      "[search] query failed:",
      error instanceof Error ? error.message : error
    );
    return NextResponse.json({ results: [], pages: [] });
  }
}
