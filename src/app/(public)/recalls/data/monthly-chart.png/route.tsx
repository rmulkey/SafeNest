import { ImageResponse } from "next/og";
import { cacheLife, cacheTag } from "next/cache";
import { CHART_FILENAME, monthlyCounts, noticeScope } from "@/lib/recalls/notice-data";

/**
 * The /recalls/data monthly chart as a downloadable PNG (1200×675): one bar
 * per month of CPSC recall date, with its value and any partial-month label,
 * the scope line and the credit. Built from the committed snapshot. The PNG
 * bytes are cached (ImageResponse reads its font at request time, which would
 * otherwise make the route render on every request). No emoji: the default
 * font has none.
 */
const WIDTH = 1200;
const HEIGHT = 675;
const BAR_AREA = 300;

function longDate(iso: string): string {
  return new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}

function shortMonth(month: string): { name: string; year: string } {
  const [y, m] = month.split("-").map(Number);
  const name = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", {
    month: "short",
    timeZone: "UTC",
  });
  return { name, year: String(y) };
}

async function chartPng(): Promise<Uint8Array> {
  "use cache";
  cacheLife("days");
  cacheTag("recall-data");
  const scope = noticeScope();
  const months = monthlyCounts();
  const max = Math.max(1, ...months.map((m) => m.count));
  const image = new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          padding: "44px 56px 36px",
          background: "#FFFFFF",
          color: "#1f3b33",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", fontSize: 30, fontWeight: 700, lineHeight: 1.2 }}>
          {`CPSC recall notices our sync stored, ${longDate(scope.first)} to ${longDate(scope.last)}: ${scope.count} notices`}
        </div>
        <div style={{ display: "flex", fontSize: 20, color: "#4a6357", marginTop: 8 }}>
          Notices per month, by CPSC recall date. The first and last months are partial. Not official totals.
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "row",
            alignItems: "flex-end",
            justifyContent: "space-between",
            marginTop: 36,
            height: BAR_AREA + 40,
            borderBottom: "2px solid #9fb8ad",
          }}
        >
          {months.map((m) => (
            <div
              key={m.month}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "flex-end",
                width: 72,
              }}
            >
              <div style={{ display: "flex", fontSize: 20, fontWeight: 700, marginBottom: 6 }}>
                {String(m.count)}
              </div>
              <div
                style={{
                  display: "flex",
                  width: 52,
                  height: Math.max(2, Math.round((m.count / max) * BAR_AREA)),
                  background: m.partial ? "#9fc7b8" : "#2D6B5A",
                  borderRadius: "4px 4px 0 0",
                }}
              />
            </div>
          ))}
        </div>
        <div style={{ display: "flex", flexDirection: "row", justifyContent: "space-between" }}>
          {months.map((m) => {
            const { name, year } = shortMonth(m.month);
            return (
              <div
                key={m.month}
                style={{
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  width: 72,
                  marginTop: 8,
                  fontSize: 17,
                  color: "#4a6357",
                }}
              >
                <div style={{ display: "flex" }}>{name}</div>
                <div style={{ display: "flex" }}>{year}</div>
                <div style={{ display: "flex", fontSize: 14, color: "#6b7f76" }}>
                  {m.partial ? `(${m.partial})` : " "}
                </div>
              </div>
            );
          })}
        </div>
        <div style={{ display: "flex", marginTop: "auto", fontSize: 17, color: "#4a6357" }}>
          Source: U.S. CPSC recall notices stored by SafeNest Toys. CC BY 4.0, credit SafeNest Toys.
        </div>
      </div>
    ),
    { width: WIDTH, height: HEIGHT }
  );
  return new Uint8Array(await image.arrayBuffer());
}

export async function GET() {
  const png = await chartPng();
  return new Response(png as BodyInit, {
    headers: {
      "content-type": "image/png",
      "content-disposition": `inline; filename="${CHART_FILENAME}"`,
    },
  });
}
