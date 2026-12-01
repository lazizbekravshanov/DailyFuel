// The trip's route, its maths and its result, loaded by the map only when a
// trip is asked for, so the map's own inline script and its first load don't
// carry them: served as /map/trip.js by src/pages/map/trip.js.ts.

import { band, distMi, sample, shapeAt, type Shape } from "../components/map/geo.ts";
import { BAND_MI, ROAD_MI, STEP_MI, type Cfg, type Corridor, type PriceRow, type Pt, type Run } from "./map.ts";
import { esc, fmt, lk } from "./text.ts";
import { TUESDAY_ASK, TUESDAY_PATH } from "../lib/tuesday.ts";

type LL = [number, number];

export { graph, route } from "./route.ts";

/**
 * A test for "within w miles of the line", for the thousands of road points a
 * trip checks: the line's samples on a half degree grid, and only the cells
 * around a point measured, on a flat earth in miles like the stops. The
 * band's polygon gives the same answer far slower.
 */
export function nearLine(line: LL[], w: number): (q: number[]) => boolean {
  const g = new Map<string, LL[]>(),
    k = (y: number, x: number) => y + "," + x;
  for (const q of line) {
    const c = k(Math.floor(q[0] * 2), Math.floor(q[1] * 2));
    (g.get(c) || g.set(c, []).get(c)!).push(q);
  }
  return ([lat, lon]) => {
    const kx = Math.cos((lat * Math.PI) / 180),
      ry = Math.ceil(w / 34),
      rx = Math.ceil(w / (34 * kx)),
      cy = Math.floor(lat * 2),
      cx = Math.floor(lon * 2);
    for (let y = cy - ry; y <= cy + ry; y++)
      for (let x = cx - rx; x <= cx + rx; x++)
        for (const q of g.get(k(y, x)) || []) {
          const dy = (q[0] - lat) * 69.1, dx = (q[1] - lon) * 69.1 * kx;
          if (dx * dx + dy * dy <= w * w) return true;
        }
    return false;
  };
}

/** The freight roads by route, as the map decodes them: lines, name (empty for an unsigned one), 1 for an interstate. */
export type Roads = [LL[][], string, number][];

/** The trip on the map: its band, its line and the A and B tags, which the map adds once the view is set. */
export const tripLayers = (L: any, res: Corridor, a: LL, b: LL): any[] => {
  const ab = (ll: LL, t: string) => L.marker(ll, { icon: L.divIcon({ className: "rab", html: t, iconSize: [20, 20] }), keyboard: false, interactive: false });
  return [L.polygon(res.ring, { className: "rb" }), L.polyline(res.line, { className: "rl" }), ab(a, "A"), ab(b, "B")];
};

/**
 * The freight roads show only along the trip: every road line with a point
 * in the band, under the line, added to the map here. A signed route is
 * named on hover or tap by an unseen twin on the markers' canvas (cv), which
 * is on top and takes every pointer; the twin sits under the markers, and
 * the canvas's tolerance makes a thin road easy to tap. Labels in the band
 * go on too; the map's data-z shows interstates (h1) from zoom 6, US routes
 * (h2) from 7 and the rest from 8.
 */
export function roadLayers(L: any, map: any, cv: any, res: Corridor, roads: Roads, labels: [string, number, number, number][]): any[] {
  const inBand = nearLine(res.line, res.road ? ROAD_MI : BAND_MI),
    I: LL[][] = [],
    O: LL[][] = [],
    under: any[] = [];
  for (const [ls, t, w] of roads) {
    const k = ls.filter((l) => l.some(inBand));
    if (!k.length) continue;
    (w ? I : O).push(...k);
    if (t) under.push(L.polyline(k, { renderer: cv, stroke: false }).bindTooltip(t, { sticky: true }));
  }
  under.push(L.polyline(I, { className: "ri" }), L.polyline(O, { className: "ro" }));
  for (const [t, y, x, w] of labels)
    if (inBand([y, x])) under.push(L.marker([y, x], { pane: "overlayPane", icon: L.divIcon({ className: "hl h" + w, html: t, iconSize: null }), keyboard: false }).addTo(map));
  for (const l of under) if (l.bringToBack) l.addTo(map).bringToBack();
  return under;
}

/**
 * The trip from a to b: along the freight highway route when there is one
 * (see src/scripts/route.ts), else the straight line, sampled every mile on a
 * route and every STEP_MI miles on a straight line; the states it crosses in
 * order (by point in polygon on each sample); and the truck stops and weigh
 * stations switched on in the legend that sit within ROAD_MI miles of a route
 * (BAND_MI of a straight line), in order along it, each under the state the
 * line is in at that mile. With no outlines loaded it is one run with no state.
 */
export function corridor(a: LL, b: LL, pts: Pt[], shapes: Shape[], path?: LL[] | null): Corridor {
  const road = !!path,
    w = road ? ROAD_MI : BAND_MI,
    line: LL[] = [],
    ats: number[] = [],
    runs: Run[] = [];
  let miles = 0;
  (path || [a, b]).forEach((q, i, all) => {
    if (!i) return;
    const p = all[i - 1];
    for (const s of sample(p[0], p[1], q[0], q[1], road ? 1 : STEP_MI).slice(line.length ? 1 : 0)) {
      const last = line[line.length - 1];
      if (last) miles += distMi(last[0], last[1], s[0], s[1]);
      line.push(s);
      ats.push(miles);
    }
  });
  let outside = false,
    was: Shape | undefined;
  line.forEach((q, i) => {
    // the state the line was just in is the likeliest, so it is tried before the rest
    const code = !shapes.length ? null : was && shapeAt(q[0], q[1], [was]) ? was.code : shapeAt(q[0], q[1], shapes),
      at = ats[i],
      r = runs[runs.length - 1];
    was = shapes.find((s) => s.code === code);
    if (shapes.length && !code) outside = true;
    else if (r && r.code === code) r.to = at;
    else runs.push({ code, from: at, to: at, hits: [] });
  });
  let hits = 0;
  if (runs.length) {
    const inBand: { p: Pt; at: number }[] = [];
    // the nearest sample, on a flat earth in miles, which is close enough within a few miles
    // the line's box, w miles wider, keeps the far stops from being measured at all
    const lat = line.map((q) => q[0]),
      lon = line.map((q) => q[1]),
      dy = w / 69,
      dx = w / (69.1 * Math.cos((Math.min(80, Math.max(...lat.map(Math.abs)) + dy) * Math.PI) / 180)),
      s0 = Math.min(...lat) - dy,
      n0 = Math.max(...lat) + dy,
      w0 = Math.min(...lon) - dx,
      e0 = Math.max(...lon) + dx;
    for (const p of pts) {
      if (!p.on || p.k === "v" || p.lat < s0 || p.lat > n0 || p.lon < w0 || p.lon > e0) continue;
      const k = Math.cos((p.lat * Math.PI) / 180);
      let best = w * w, at = -1;
      line.forEach((q, i) => {
        const dy = (q[0] - p.lat) * 69.1, dx = (q[1] - p.lon) * 69.1 * k, d = dx * dx + dy * dy;
        if (d <= best) (best = d), (at = ats[i]);
      });
      if (at >= 0) inBand.push({ p, at });
    }
    inBand.sort((x, y) => x.at - y.at);
    for (const h of inBand) {
      // the run the line is in at that mile, or the nearest one across a border or a stretch of water
      let best = runs[0], gap = Infinity;
      for (const r of runs) {
        const g = h.at < r.from ? r.from - h.at : h.at > r.to ? h.at - r.to : 0;
        if (g < gap) {
          gap = g;
          best = r;
        }
      }
      best.hits.push(h);
      hits++;
    }
  }
  const p = path || [],
    n = p.length,
    ends: [number, number] = n > 2 ? [distMi(...p[0], ...p[1]), distMi(...p[n - 2], ...p[n - 1])] : [0, 0];
  return { miles, line, ring: band(line, w), runs, outside, hits, road, direct: distMi(...a, ...b), ends };
}

/** A route this many times the straight line, plus LONG_MI, goes the long way, and the result says so. */
export const LONG_X = 1.6;
export const LONG_MI = 30;
/** A town this far from the nearest freight highway has a straight stretch to it, and the result says so. */
export const END_MI = 25;

/** Miles per gallon when the driver hasn't said: a loaded tractor trailer gets about this. */
export const MPG = 6.5;

/** Average miles per hour when the driver hasn't said: about a loaded truck's over a day, stops for fuel aside. */
export const MPH = 55;
/** The hours of driving where a trip is marked: the 30 minute break due after 8, and the 11 hour limit (FMCSA hours of service). */
export const HOURS = [8, 11];

/** The average speed a driver typed, or null when it isn't one: 20 to 80. */
export const readMph = (v: string): number | null => {
  const n = +v.trim();
  return n >= 20 && n <= 80 ? n : null;
};

/** "5 hours 20 minutes", to the nearest 5 minutes, and never less than 5. */
export const hoursText = (h: number): string => {
  const m = Math.max(5, Math.round((h * 60) / 5) * 5),
    hh = Math.floor(m / 60),
    mm = m % 60;
  return [hh ? `${hh} ${hh == 1 ? "hour" : "hours"}` : "", mm ? `${mm} minutes` : ""].filter(Boolean).join(" ");
};

/** The miles per gallon a driver typed, or null when it isn't a truck's: 2 to 20. */
export const readMpg = (v: string): number | null => {
  const n = +v.trim();
  return n >= 2 && n <= 20 ? n : null;
};

/** "Miles 0 to 150", rounded to whole miles. */
export const milesText = (r: Run, last: number): string =>
  `Miles ${Math.round(r.from)} to ${Math.round(r.to === r.from ? Math.min(r.to + STEP_MI, last) : r.to)}`;

/**
 * The trip's miles in each state, in the order the line first enters it,
 * for the fuel table and a driver's IFTA miles. A state the line crosses back
 * into adds up. Each border sits halfway between the last mile in one state
 * and the first in the next, so the miles over water or another country are
 * shared by the states either side and the states add up to the whole trip;
 * whole miles are rounded so they still add up to the rounded total.
 */
export function stateMiles(res: Corridor): [string | null, number][] {
  const by = new Map<string | null, number>(),
    rs = res.runs;
  rs.forEach((r, i) => {
    const from = i ? (rs[i - 1].to + r.from) / 2 : 0,
      to = i < rs.length - 1 ? (r.to + rs[i + 1].from) / 2 : res.miles;
    by.set(r.code, (by.get(r.code) || 0) + to - from);
  });
  const all = [...by],
    whole = all.map(([c, m]): [string | null, number] => [c, Math.floor(m)]);
  let left = Math.round(res.miles) - whole.reduce((t, x) => t + x[1], 0);
  // the largest remainders take the miles the rounding down left over
  for (const i of all.map((_, i) => i).sort((x, y) => (all[y][1] % 1) - (all[x][1] % 1))) if (left-- > 0) whole[i][1]++;
  return whole;
}

const usd = (n: number) => "$" + fmt(Math.round(n));
const gal = (n: number) => (n < 100 ? n.toFixed(1) : fmt(Math.round(n)));


/**
 * Which buttons the result has: 2 with the map, every stop's name opening it
 * and Show every stop; 1 with no map, Share this trip and Print trip sheet
 * only; 0 for the copy kept on the phone, which may be shown with no signal,
 * when the script behind those buttons (acts) may not have come.
 */
export type Btns = 0 | 1 | 2;

/**
 * Share this trip sends its link and one sentence, or copies them where the
 * phone can't share; Print trip sheet prints it. The map sets this as the
 * result's click handler each time it shows a trip.
 */
export const acts = (win: any, say: (s: string) => void) => (e: Event) => {
  const t = e.target as Element,
    s = t.closest("[data-share]") as HTMLElement | null,
    n = win.navigator;
  if (t.closest("[data-print]")) win.print();
  if (!s) return;
  const text = s.dataset.share!,
    url = win.location.href.split("#")[0] + s.dataset.u;
  return Promise.resolve()
    .then(() => (n.share ? n.share({ text, url }) : n.clipboard.writeText(`${text} ${url}`).then(() => say("Copied the trip and its link."))))
    .catch((x: any) => x.name != "AbortError" && say(`Copy the trip's link: ${url}`));
};

/**
 * The trip's result: the line and the fuel it takes; the price in each state
 * it crosses (once, where the line first enters it, however often it
 * crosses back) and the lowest of them; the miles, gallons and fuel in each
 * state at the driver's miles per gallon and the state's weekly average;
 * then one table of the places along the line in order, a row for each
 * stretch's state with its miles and tax.
 * Many states share one regional average, so the lowest is named only when
 * some state on the line is above it, and a tie names every state in it.
 * It comes in three blocks in reading order (.r1 the summary and prices, .r2
 * the miles, fuel and hours, .r3 the places), which map.astro sets in two
 * columns on a wide screen and leaves as one on a phone and on paper.
 */
export function stripHtml(res: Corridor, aLabel: string, bLabel: string, cfg: Cfg, btns: Btns, mpg = MPG, mph = MPH): string {
  // a map page from before Btns passes true here, and keeps its Show every stop
  const withButtons = btns == 2 || (btns as unknown) === true;
  const byCode: Record<string, PriceRow> = {},
    seen: PriceRow[] = [],
    num = (r: PriceRow) => +r[2]!.slice(1);
  for (const r of cfg.px) byCode[r[0]] = r;
  // the miles where the hours marks fall on this trip, and the stretch each falls in, nearest as for a stop
  // (none on a straight line, which can't be driven mile for mile)
  const marks = res.road ? HOURS.map((hr): [number, number] => [hr, hr * mph]).filter(([, at]) => at < res.miles) : [],
    runOf = (at: number) => res.runs.reduce((b, r) => (gap(r, at) < gap(b, at) ? r : b), res.runs[0]),
    gap = (r: Run, at: number) => (at < r.from ? r.from - at : at > r.to ? at - r.to : 0);
  // the fuel at each state's weekly average; a state with no weekly price adds miles but no dollars
  let gals = 0,
    cost = 0,
    unpriced = 0,
    fuel = "";
  // a column to fill in on the printed sheet, for a driver's IFTA record; the screen doesn't show it
  const blank = `<td class="pr">`;
  for (const [code, m] of stateMiles(res)) {
    const row = code ? byCode[code] : null,
      g = m / mpg;
    gals += g;
    if (row && row[2]) cost += g * num(row);
    else unpriced += m;
    fuel += `<tr><td>${row ? esc(row[1]) : "State not known"}<td class="num">${fmt(m)}<td class="num">${gal(g)}<td class="num">${row && row[2] ? usd(g * num(row)) : "No price"}${blank}`;
  }
  // The share sends the link and one sentence; the week names whose averages the fuel is at
  const wk = cfg.wk.replace(/^Week/, "week").replace(/ prices$/, ""),
    say = `${aLabel} to ${bLabel}: ${fmt(Math.round(res.miles))} miles ${res.road ? "on freight highways" : "in a straight line"}${cost ? `, about ${gal(gals)} gallons of diesel, about ${usd(cost)} at ${mpg} miles per gallon and each state's weekly average for the ${wk}${unpriced ? `, not counting ${fmt(unpriced)} miles with no weekly price` : ""}` : ""}.`;
  let h = `<div class="rx"><div class="r1"><p class="rsum" tabindex="-1"><b>${esc(aLabel)}</b> to <b>${esc(bLabel)}</b>, ${fmt(Math.round(res.miles))} miles ${res.road ? "on freight highways" : "in a straight line"}</p>`,
    rest = "";
  if (cost)
    h += `<p class="rfuel">About ${gal(gals)} gallons of diesel, about <b>${usd(cost)}</b> at ${mpg} miles per gallon${unpriced ? `, not counting ${fmt(unpriced)} miles with no weekly price` : ""}</p>` +
      // a plain link to a page, so its visits count the interest; not on paper
      `<p class="rtue"><a href="${TUESDAY_PATH}">${TUESDAY_ASK}</a></p>`;
  // The freight network has no road on some lanes, and a town can sit far
  // from it; the miles and the states are then rough, and the result says so.
  if (res.road && res.direct && res.miles > LONG_X * res.direct + LONG_MI)
    h += `<p>The freight highways go the long way here: ${fmt(Math.round(res.miles))} miles, against ${fmt(Math.round(res.direct))} in a straight line. The roads you take may be shorter, and their miles by state may differ.</p>`;
  (res.ends || []).forEach((m, i) => {
    if (m > END_MI) h += `<p>${esc(i ? bLabel : aLabel)} is ${fmt(Math.round(m))} miles from the nearest freight highway, so the line runs straight for that stretch.</p>`;
  });
  if (res.outside) h += `<p class="fine">Part of the line runs over water or outside the 50 states.</p>`;
  if (btns) h += `<p class="racts"><button class="btn" data-share="${esc(say)}" data-u="#${encodeURIComponent(aLabel + "|" + bLabel)}">Share this trip</button> <button class="btn" data-print>Print trip sheet</button>`;
  if (withButtons) h += ` <button class="btn" data-clr>Show every stop</button>`;
  h += `<ul class="rp">`;
  for (const r of res.runs) {
    const row = r.code ? byCode[r.code] : null,
      k = r.hits.length;
    if (row && !seen.includes(row)) {
      seen.push(row);
      h += `<li><b>${esc(row[1])}</b> ${row[2] ? `${row[2]} <span class="${row[4]}">${row[3] || ""}</span>` : "No weekly price"}`;
    }
    rest += `<tr class="rg"><th colspan="2">${row ? esc(row[1]) : "State not known"}: ${k} ${k == 1 ? "place" : "places"}, ${milesText(r, res.miles).toLowerCase()}${row ? `, state tax ${row[6]}` : ""}`;
    // the stretch's stops and the hours marks that fall in it, in mile order
    const rows: [number, string][] = r.hits.map((x) => [x.at, `<tr><td class="num">${Math.round(x.at)}<td>${withButtons ? lk(x.p.i, x.p.n) : esc(x.p.n)}`]);
    for (const [hr, at] of marks) if (runOf(at) == r) rows.push([at, `<tr class="hm"><td class="num">${Math.round(at)}<td>${hr} hours of driving`]);
    for (const [, t] of rows.sort((x, y) => x[0] - y[0])) rest += t;
  }
  h += `</ul>`;
  // "$10.100" sorts before "$9.900" as text, so the numbers are compared
  const priced = seen.filter((r) => r[2]),
    lo = Math.min(...priced.map(num)),
    low = priced.filter((r) => num(r) == lo);
  if (low.length < priced.length)
    h += `<p>Lowest weekly average on this line: <b>${esc(low.map((r) => r[1]).join(", ").replace(/, ([^,]*)$/, " and $1"))}, ${low[0][2]}</b></p>`;
  // planning miles only: the sheet makes no claim about any filing (IFTA or other), and says real miles come from the driver's records
  h += `</div><div class="r2"><h3 class="rh">Miles and fuel by state</h3><p class="fine">Miles by state along the main freight highways, for planning. Your real miles come from your ELD or trip records.</p><p class="fine">At ${mpg} miles per gallon and each state's weekly average, not any one stop's price.</p>`;
  h += `<table class="rf"><thead><tr><th>State<th class="num">Miles<th class="num">Gallons<th class="num">Fuel<th class="pr">Fuel bought, gallons<tbody>${fuel}`;
  h += `<tr class="tot"><th>Total<td class="num">${fmt(Math.round(res.miles))}<td class="num">${gal(gals)}<td class="num">${cost ? usd(cost) : "No price"}${blank}</table>`;
  // The odometer at the start, at every state line in road order (a state
  // crossed back into is crossed again) and at the end: the sheet's other
  // column to fill in, for IFTA. Paper only.
  h += `<h3 class="rh po">State lines</h3><table class="rf po"><thead><tr><th>Where<th class="num">About mile<th class="pr">Odometer<tbody><tr><td>Start, ${esc(aLabel)}<td class="num">0${blank}`;
  res.runs.forEach((r, i) => {
    const was = res.runs[i - 1],
      name = (x: Run) => (x.code && byCode[x.code] ? esc(byCode[x.code][1]) : "State not known");
    if (was) h += `<tr><td>${name(was)} to ${name(r)}<td class="num">${fmt(Math.round((was.to + r.from) / 2))}${blank}`;
  });
  h += `<tr><td>End, ${esc(bLabel)}<td class="num">${fmt(Math.round(res.miles))}${blank}</table>`;
  // The hours of driving at the driver's average speed, and where the 8 and
  // 11 hour marks fall, with the last truck stop before each: a rough guide
  // for planning, never the driver's log.
  h += `<h3 class="rh">Hours of driving</h3><p>About ${hoursText(res.miles / mph)} of driving at ${mph} miles per hour${res.road ? "" : ", from the straight line, so longer on the road"}.</p>`;
  if (marks.length) {
    h += `<ul class="hrs">`;
    for (const [hr, at] of marks) {
      const stop = res.runs.flatMap((r) => r.hits).filter((x) => x.p.k == "s" && x.at <= at).pop();
      h += `<li><b>${hr} hours</b> at mile ${fmt(Math.round(at))}. ${stop ? `Last truck stop on the map before it: ${withButtons ? lk(stop.p.i, stop.p.n) : esc(stop.p.n)}, mile ${fmt(Math.round(stop.at))}.` : "No truck stop on the map before it."}`;
    }
    h += `</ul>`;
  }
  h += `<p class="fine">A rough guide from your average speed, not your log. Plan your own breaks and stops.</p>`;
  return h + `</div><div class="r3"><h3 class="rh">${fmt(res.hits)} ${res.hits == 1 ? "place" : "places"} along the route</h3><table class="rs"><thead><tr><th class="num">Mile<th>Name<tbody>${rest}</table></div></div>`;
}
