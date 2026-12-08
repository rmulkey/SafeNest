import { CSV_FILENAME, buildNoticesCsv } from "@/lib/recalls/notice-data";

/**
 * The /recalls/data CSV: every stored notice with its CPSC title, link and
 * hazard classification. Built from the committed snapshot, so it is static
 * and prerendered at build time.
 */
export function GET() {
  return new Response(buildNoticesCsv(), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${CSV_FILENAME}"`,
    },
  });
}
