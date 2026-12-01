// Build time pieces of the map page: the list's rows (which are also where
// the script reads every marker from), the JSON block the script reads the
// rest from, the 51 price rows for the route strip, and the legend's lines.

import { buildSync } from "esbuild";
import { resolve } from "node:path";
import { moveClass } from "../../lib/bins.ts";
import { formatDate } from "../../lib/dates.ts";
import { changeWords, formatPrice } from "../../lib/format.ts";
import type { MapData, MapPoint } from "../../lib/mapdata.ts";
import { regionLabel } from "../../lib/og.ts";
import type { SiteData } from "../../lib/site.ts";
import { formatCpg } from "../../lib/tax.ts";
import type { Cfg, PriceRow } from "../../scripts/map.ts";
import { CHAINS } from "./chains.ts";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Four decimals is 11 metres, finer than any zoom the page allows can show. */
const ll = (n: number) => String(Math.round(n * 10000) / 10000);

/**
 * One row per point, written by hand rather than by Astro so the 2,700 rows
 * stay small: the cell end tags are left out, which HTML allows. Name, type
 * and state are the cells; everything else is a data attribute the script
 * reads (see src/scripts/map.ts). The name says the signed freight highway
 * the place is on, when one is within NEAR_ROAD_KM, so three Pilots in one
 * state read apart: "Pilot, near I 70". The popup, the list and the trip's
 * rows all print it.
 */
export function rowsHtml(points: MapPoint[]): string {
  let h = "";
  for (const p of points) {
    h += `<tr data-f="${p.filter}" data-l="${ll(p.lat)},${ll(p.lon)}"`;
    if (p.sources !== "o") h += ` data-s="${p.sources}"`;
    if (p.dir) h += ` data-d="${p.dir[0]}"`;
    if (p.kind === "v" && p.chain) h += ` data-c="${p.chain}"`;
    const road = p.highway ? `, near ${p.highway.split(",")[0]}` : "";
    h += `><td>${esc(p.name + road)}<td>${esc(p.type)}<td>${p.state ?? ""}`;
  }
  return h;
}

/**
 * The route strip's 51 rows, from the site's own loaders: the EIA weekly
 * price and move for the state's region (never AAA, whatever the mode, since
 * the strip says it is EIA's regional average), the region plate, and the
 * state tax from FHWA's table: "n/a" where the table has none, and where its
 * rate is out of date, "out of date." and what the state changed, the same
 * note its page shows.
 */
/** Short caveats for the states whose per gallon figure isn't what every truck pays; the state pages carry the full notes. */
const TAX_CAVEAT: Record<string, string> = {
  AZ: "the truck rate",
  KY: "motor carriers also pay a surtax",
  OR: "trucks over 26,000 lb pay weight mile tax instead",
};

export function priceRows(site: SiteData): PriceRow[] {
  return site.states.map((s) => {
    const m = s.eia;
    const t = s.tax;
    const tax = t?.stale
      ? `out of date. ${t.stale}`
      : t && t.state !== null
        ? formatCpg(t.state) + (TAX_CAVEAT[s.code] ? `, ${TAX_CAVEAT[s.code]}` : "")
        : "n/a";
    return [
      s.code,
      s.name,
      m ? formatPrice(m.price) : null,
      // the move in words, "down 15.4¢", so the trip's prices never rest on a minus sign
      m && m.change !== null ? changeWords(m.change).toLowerCase() : null,
      m ? moveClass(m.change, "weekly") : "muted",
      s.eia_series ? regionLabel(s, site) : "EIA doesn't survey this state",
      tax,
    ];
  });
}

/** The licence of the map's CC BY sources (Iowa DOT, GeoNames), linked wherever the site names it. */
export const CC_BY = "https://creativecommons.org/licenses/by/4.0/";
/** Iowa DOT's weigh scale layer, where data/map/weigh_ia.json comes from (its source_url), linked from the credits. */
export const IOWA_DOT = "https://services.arcgis.com/8lRhdTsQyJpO52F1/arcgis/rest/services/Weigh_Scale_View/FeatureServer/0";

/** The lower 48 and the box the map may pan in: all 50 states, the far Aleutians shifted west of 180. */
export const LOWER48: [[number, number], [number, number]] = [[24.4, -124.8], [49.4, -66.9]];
export const MAX_BOUNDS: [[number, number], [number, number]] = [[15, -190], [72.5, -60]];

export interface BaseMap {
  /** Leaflet's tile URL template */
  url: string;
  /** the one other host the page talks to, for the preconnect and the credits */
  origin: string;
  /** who drew it, linked, for the credits under the map */
  credit: { name: string; href: string };
}

/**
 * The base map under /map. CARTO's light map when the build has a CARTO
 * basemaps key (CARTO_BASEMAPS_KEY; free, carto.com/basemaps/apikey), since
 * CARTO has watermarked keyless tiles since September 23, 2026. Without one,
 * OpenStreetMap's own tiles, which need no key and are fine for a light
 * site under OSM's tile usage policy. The page turns either one grey.
 */
export function baseMap(env: Record<string, string | undefined> = process.env): BaseMap {
  const key = env.CARTO_BASEMAPS_KEY?.trim();
  if (key) {
    return {
      url: `https://a.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(key)}`,
      origin: "https://a.basemaps.cartocdn.com",
      credit: { name: "CARTO", href: "https://carto.com/attributions" },
    };
  }
  return {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    origin: "https://tile.openstreetmap.org",
    credit: { name: "OpenStreetMap", href: "https://www.openstreetmap.org/copyright" },
  };
}

export function mapConfig(site: SiteData, data: MapData): Cfg {
  const c: Cfg["c"] = {};
  for (const ch of CHAINS) c[ch.key] = [ch.name, ch.letter, ch.locator];
  const period = site.latest.eia?.period;
  return {
    c,
    px: priceRows(site),
    wk: period ? `Week of ${formatDate(period)} prices` : "No weekly prices",
    mb: MAX_BOUNDS,
    l48: LOWER48,
    ly: (["states", "roads", "places"] as const).filter((k) => data.present[k]),
    tl: baseMap().url,
    // a pin only, never directions: phone routing ignores truck height and weight limits
    gm: "https://www.google.com/maps/search/?api=1&query=",
  };
}

/** JSON for a <script type="application/json"> block: nothing in it can close the tag. */
export const jsonBlock = (v: unknown): string => JSON.stringify(v).replace(/</g, "\\u003c");

/** Every point by what it is, for the page's meta line and description. */
export function tally(data: MapData): { stops: number; weigh: number; service: number } {
  let stops = 0;
  for (const ch of CHAINS) stops += data.counts[ch.key] ?? 0;
  return { stops, weigh: data.counts.w ?? 0, service: data.counts.v ?? 0 };
}

let script: string | null = null;

/**
 * src/scripts/map.ts and the geometry it imports, bundled and minified into
 * one inline module that calls init. esbuild comes with Astro, and the
 * build runs from the project root.
 */
export function mapScript(): string {
  if (script) return script;
  const root = process.cwd();
  const out = buildSync({
    stdin: {
      contents: `import { init } from "./src/scripts/map.ts"; init(document, window);`,
      resolveDir: root,
      sourcefile: "map-entry.ts",
      loader: "ts",
    },
    absWorkingDir: resolve(root),
    bundle: true,
    minify: true,
    format: "iife",
    target: "es2020",
    legalComments: "none",
    write: false,
  });
  script = out.outputFiles[0].text.trim();
  return script;
}
