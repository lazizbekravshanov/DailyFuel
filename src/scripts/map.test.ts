// The map page's script, in the parts that are plain functions: reading a
// row back into a point, the base layers' decoding, finding a place, the
// trip's maths and markup, the popup, the marker sizes, the sort.
// Plus the chains' letters, which are all that tells their ink dots apart.

import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import { CHAINS } from "../components/map/chains.ts";
import { bearing, destination, distMi } from "../components/map/geo.ts";
import { rowsHtml } from "../components/map/page.ts";
import { placesPayload, statesPayload, type MapPoint, type MapStateShape } from "../lib/mapdata.ts";
import {
  BAND_MI,
  decodePlaces,
  decodeStates,
  esc,
  findPlace,
  popupHtml,
  radius,
  readRow,
  type Cfg,
  type PriceRow,
  type Places,
  type Pt,
} from "./map.ts";
import { acts, corridor, END_MI, HOURS, hoursText, LONG_MI, LONG_X, MPG, MPH, readMph, readMpg, stateMiles, stripHtml } from "./trip.ts";


describe("the chains", () => {
  it("are seven, each with its own letter and a locator, and no colour of their own", () => {
    expect(CHAINS).toHaveLength(7);
    expect(new Set(CHAINS.map((c) => c.letter)).size).toBe(7);
    for (const ch of CHAINS) {
      expect(ch).not.toHaveProperty("ink");
      expect(ch.locator).toMatch(/^https:\/\//);
    }
  });
});

// Boxes standing in for four states on I 80, enough for the maths.
const box = (code: string, w: number, s: number, e: number, n: number): MapStateShape => ({
  code,
  name: code,
  geometry: { type: "Polygon", coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]] },
  bbox: [w, s, e, n],
});
const STATES = [box("IL", -91.5, 37, -87.5, 42.5), box("IA", -96.5, 40.4, -91.5, 43.5), box("NE", -104.05, 40, -96.5, 43), box("WY", -111, 41, -104.05, 45)];
const shapes = decodeStates(statesPayload(STATES));

// the state rows of a trip's table, read as text: its end tags are left out as HTML allows, which linkedom can't nest
const groups = (html: string): string[] => Array.from(html.matchAll(/<tr class="rg"><th colspan="2">([^<]*)/g), (m) => m[1]);

const CHICAGO: [number, number] = [41.878, -87.63];
const CHEYENNE: [number, number] = [41.14, -104.82];

function pt(i: number, f: string, lat: number, lon: number, n = "Stop", st = "IL"): Pt {
  const k = f === "w" ? "w" : f === "v" ? "v" : "s";
  return { i, tr: null, f, k, lat, lon, n, t: k === "s" ? CHAINS.find((c) => c.key === f)!.name : k === "w" ? "Weigh station" : "Repair and lube", st, s: "o", d: "", c: k === "s" ? f : "", on: true };
}

const CFG: Cfg = {
  c: Object.fromEntries(CHAINS.map((c) => [c.key, [c.name, c.letter, c.locator]])),
  px: [
    ["IL", "Illinois", "$6.250", "up 30.4¢", "up", "Midwest weekly average, shared by 15 states", "54.5¢"],
    ["IA", "Iowa", "$6.250", "up 30.4¢", "up", "Midwest weekly average, shared by 15 states", "32.5¢"],
    ["NE", "Nebraska", "$6.250", "up 30.4¢", "up", "Midwest weekly average, shared by 15 states", "29.6¢"],
    ["WY", "Wyoming", "$6.066", "down 2.0¢", "down", "Rocky Mountain weekly average, shared by 5 states", "24.0¢"],
    ["AK", "Alaska", null, null, "muted", "EIA doesn't survey this state", "8.95¢"],
  ],
  wk: "Week of Sep 14, 2026 prices",
  mb: [[15, -190], [72.5, -60]],
  l48: [[24.4, -124.8], [49.4, -66.9]],
  ly: ["states"],
  tl: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  gm: "https://www.google.com/maps/search/?api=1&query=",
};

/** A point `off` miles to the left (south, going west) of the Chicago to Cheyenne line, `at` miles along it. */
function along(at: number, off: number): [number, number] {
  const brg = bearing(...CHICAGO, ...CHEYENNE);
  const onLine = destination(...CHICAGO, brg, at);
  return destination(onLine[0], onLine[1], bearing(...onLine, ...CHEYENNE) - 90, off);
}

describe("the route strip", () => {
  const pts = [
    pt(0, "pilot", ...along(30, 10), "Pilot Joliet"),
    pt(1, "w", ...along(300, -20), "Weigh station, I 80 westbound", "IA"),
    pt(2, "loves", ...along(600, 24), "Love's", "NE"),
    pt(3, "loves", ...along(600, 30), "Far Love's", "NE"), // outside the band
    pt(4, "v", ...along(100, 0), "Speedco", "IL"), // service points are not listed
    pt(5, "ta", ...along(880, 3), "TA Cheyenne", "WY"),
    pt(6, "flyingj", 42.0, -80.0, "Behind A", "PA"), // east of Chicago, before the line starts
  ];

  it("walks the line west, state by state, with the stops inside the band in order", () => {
    const res = corridor(CHICAGO, CHEYENNE, pts, shapes);
    expect(Math.round(res.miles)).toBe(Math.round(distMi(...CHICAGO, ...CHEYENNE)));
    expect(res.runs.map((r) => r.code)).toEqual(["IL", "IA", "NE", "WY"]);
    expect(res.runs[0].from).toBe(0);
    expect(res.runs[3].to).toBeCloseTo(res.miles, 5);
    const names = res.runs.flatMap((r) => r.hits.map((h) => h.p.n));
    expect(names).toEqual(["Pilot Joliet", "Weigh station, I 80 westbound", "Love's", "TA Cheyenne"]);
    expect(res.runs[1].hits.map((h) => h.p.n)).toEqual(["Weigh station, I 80 westbound"]);
    const ats = res.runs.flatMap((r) => r.hits.map((h) => h.at));
    expect([...ats].sort((a, b) => a - b)).toEqual(ats);
    expect(res.hits).toBe(4);
    expect(res.outside).toBe(false);
    // a closed band around the line
    expect(res.ring[0]).toEqual(res.ring[res.ring.length - 1]);
    expect(res.line.length).toBeGreaterThan(res.miles / 5);
  });

  it("leaves out what the legend has switched off", () => {
    const off = pts.map((p) => ({ ...p, on: p.f !== "loves" }));
    const res = corridor(CHICAGO, CHEYENNE, off, shapes);
    expect(res.runs.flatMap((r) => r.hits.map((h) => h.p.n))).not.toContain("Love's");
    expect(res.hits).toBe(3);
  });

  it("says so when the line leaves the states it knows, and copes with no outlines at all", () => {
    const res = corridor(CHICAGO, [41.14, -115], pts, shapes);
    expect(res.outside).toBe(true);
    const none = corridor(CHICAGO, CHEYENNE, pts, []);
    expect(none.runs.map((r) => r.code)).toEqual([null]);
    expect(none.hits).toBe(4);
  });

  it("prints the line, each state's weekly price and its move in words, the lowest, then every place along the route, and no dash as punctuation", () => {
    const res = corridor(CHICAGO, CHEYENNE, pts, shapes);
    const html = stripHtml(res, "Chicago, IL", "Cheyenne, WY", CFG, 2);
    const d = parseHTML(`<div>${html}</div>`).document;
    const t = (e: Element | null) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
    expect(t(d.querySelector(".rsum"))).toMatch(/^Chicago, IL to Cheyenne, WY, 8\d\d miles in a straight line$/);
    // one line per state: the name, the weekly price, the move in words
    const lines = Array.from(d.querySelectorAll(".rp li")).map(t);
    expect(lines).toEqual(["Illinois $6.250 up 30.4¢", "Iowa $6.250 up 30.4¢", "Nebraska $6.250 up 30.4¢", "Wyoming $6.066 down 2.0¢"]);
    // colour only on the change: the move wears up or down, the name and the price wear nothing
    const moves = Array.from(d.querySelectorAll(".rp li span"));
    expect(moves.map((m) => m.getAttribute("class"))).toEqual(["up", "up", "up", "down"]);
    expect(moves.map(t)).toEqual(["up 30.4¢", "up 30.4¢", "up 30.4¢", "down 2.0¢"]);
    expect(d.querySelectorAll(".rp li [class]")).toHaveLength(4);
    // the lowest is named as a weekly average, never as a cheapest stop
    expect(t(d.querySelector("div"))).toContain("Lowest weekly average on this line: Wyoming, $6.066");
    // then one table of every place along the line, in order, under a row for each state with its miles and tax
    expect(Array.from(d.querySelectorAll("h3.rh")).map(t)).toEqual(["Miles and fuel by state", "State lines", "Hours of driving", "4 places along the route"]);
    const sums = groups(html);
    expect(sums).toHaveLength(4);
    expect(sums[0]).toMatch(/^Illinois: 1 place, miles 0 to \d+, state tax 54\.5¢$/);
    expect(sums[1]).toMatch(/^Iowa: 1 place, miles \d+ to \d+, state tax 32\.5¢$/);
    expect(sums[3]).toMatch(/^Wyoming: 1 place, miles \d+ to 8\d\d, state tax 24\.0¢$/);
    // a Mile and Name table, its end tags left out as HTML allows (which linkedom can't nest, so read as text)
    expect(html.match(/<table class="rs"><thead><tr><th class="num">Mile<th>Name<tbody>/g)).toHaveLength(1);
    expect(html).toMatch(/<tr><td class="num">\d+<td><button class="lk" data-i="0">Pilot Joliet<\/button>/);
    const text = d.querySelector("div")!.textContent!;
    expect(text).toContain("Illinois");
    expect(text).not.toMatch(/[–—]|\s-\s/);
    expect(text).not.toMatch(/[▲▼▴▾△▽◆⬆⬇↑↓→←‹›✓]/);
    expect(text).not.toMatch(/cheapest|truck route/i);
    // the move never rests on a sign
    expect(text).not.toMatch(/[+−]\d/);
    // each name opens its marker
    expect(d.querySelectorAll(".rs .lk[data-i]")).toHaveLength(4);
    // a straight line has no hours marks (the marks' stops open their markers too, see the trip sheet's tests)
    expect(d.querySelectorAll(".hrs")).toHaveLength(0);
    expect(stripHtml(res, "A", "B", CFG, 1)).not.toContain("class=\"lk\"");
  });

  it("finds the lowest weekly average by number, names every state in a tie, and names none when nothing on the line is higher", () => {
    const res = corridor(CHICAGO, CHEYENNE, [], shapes);
    const prices = (by: Record<string, string | null>): Cfg => ({
      ...CFG,
      px: CFG.px.map((r): PriceRow => (r[0] in by ? [r[0], r[1], by[r[0]], r[3], r[4], r[5], r[6]] : r)),
    });
    // "$10.100" sorts before "$9.900" as text; the line compares the numbers
    expect(stripHtml(res, "A", "B", prices({ IL: "$10.100", IA: "$9.900", NE: "$10.000", WY: "$11.000" }), 1)).toContain(
      "Lowest weekly average on this line: <b>Iowa, $9.900</b>",
    );
    // states that share the lowest regional average are named together, never the first of them alone
    expect(stripHtml(res, "A", "B", prices({ IL: "$6.000", IA: "$6.000", NE: "$6.500", WY: "$6.500" }), 1)).toContain(
      "Lowest weekly average on this line: <b>Illinois and Iowa, $6.000</b>",
    );
    expect(stripHtml(res, "A", "B", prices({ IL: "$6.000", IA: "$6.000", NE: "$6.000", WY: "$6.500" }), 1)).toContain(
      "<b>Illinois, Iowa and Nebraska, $6.000</b>",
    );
    // one region's average all along the line: no state is lower than another
    expect(stripHtml(res, "A", "B", prices({ IL: "$6.526", IA: "$6.526", NE: "$6.526", WY: "$6.526" }), 1)).not.toContain("Lowest");
    // one state with a price has nothing to compare
    expect(stripHtml(res, "A", "B", prices({ IL: "$6.000", IA: null, NE: null, WY: null }), 1)).not.toContain("Lowest");
  });

  it("prices a state once however often the line crosses back into it, and lists each stretch", () => {
    // a line along a border, like Cincinnati to Louisville: in and out of the same states
    const run = (code: string, from: number, to: number) => ({ code, from, to, hits: [] });
    const res = {
      miles: 100, line: [], ring: [], outside: false, hits: 0, road: false,
      runs: [run("IL", 0, 20), run("IA", 25, 40), run("IL", 45, 60), run("IA", 65, 80), run("WY", 85, 100)],
    };
    const d = parseHTML(`<div>${stripHtml(res, "A", "B", CFG, 1)}</div>`).document;
    const t = (e: Element | null) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
    expect(Array.from(d.querySelectorAll(".rp li")).map(t)).toEqual(["Illinois $6.250 up 30.4¢", "Iowa $6.250 up 30.4¢", "Wyoming $6.066 down 2.0¢"]);
    expect(t(d.querySelector("div"))).toContain("Lowest weekly average on this line: Wyoming, $6.066");
    // the places still sit stretch by stretch, in order along the line
    expect(groups(stripHtml(res, "A", "B", CFG, 1)).map((s) => s.split(":")[0])).toEqual(["Illinois", "Iowa", "Illinois", "Iowa", "Wyoming"]);
    // two states on one average, crossed five times: still no lowest
    const two = { ...res, runs: res.runs.slice(0, 4) };
    expect(stripHtml(two, "A", "B", CFG, 1)).not.toContain("Lowest");
  });

  it("says No weekly price where the survey has none, and lists a stretch with nothing in it as 0 places", () => {
    const res = corridor([61.2, -149.9], [64.8, -147.7], [], [box("AK", -170, 51, -130, 71.5)]);
    const html = stripHtml(res, "Anchorage, AK", "Fairbanks, AK", CFG, 2);
    const d = parseHTML(`<div>${html}</div>`).document;
    const t = (e: Element | null) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
    expect(Array.from(d.querySelectorAll(".rp li")).map(t)).toEqual(["Alaska No weekly price"]);
    // no price, so nothing to colour and nothing lowest
    expect(d.querySelectorAll(".rp li span")).toHaveLength(0);
    expect(html).not.toContain("$");
    expect(html).not.toContain("Lowest");
    expect(groups(html)).toHaveLength(1);
    expect(groups(html)[0]).toMatch(/^Alaska: 0 places, miles 0 to 2\d\d, state tax 8\.95¢$/);
    expect(t(d.querySelectorAll("h3.rh")[3])).toBe("0 places along the route");
    expect(html).not.toContain('<tr><td class="num">');
    // with no outlines the places still list, under a state not known, and no price is guessed
    const none = stripHtml(corridor(CHICAGO, CHEYENNE, pts, []), "A", "B", CFG, 1);
    expect(none).toContain('<tr class="rg"><th colspan="2">State not known: 4 places, miles 0 to');
    expect(none).not.toContain("$");
  });

  it("adds up each state's miles to the whole trip, a state crossed back into counting once, and prices the fuel at each state's weekly average", () => {
    const run = (code: string, from: number, to: number) => ({ code, from, to, hits: [] });
    const res = {
      miles: 100, line: [], ring: [], outside: false, hits: 0, road: true,
      runs: [run("IL", 0, 20), run("IA", 25, 40), run("IL", 45, 60), run("IA", 65, 80), run("WY", 85, 100)],
    };
    // each border sits halfway between the two states' samples; IL and WY tie on the leftover mile and the first takes it
    expect(stateMiles(res)).toEqual([["IL", 43], ["IA", 40], ["WY", 17]]);
    const html = stripHtml(res, "A", "B", CFG, 1, 10);
    const d = parseHTML(`<div>${html}</div>`).document;
    const t = (e: Element | null) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();
    // 4.3 gallons at $6.250, 4.0 at $6.250 and 1.7 at $6.066
    expect(t(d.querySelector(".rfuel"))).toBe("About 10.0 gallons of diesel, about $62 at 10 miles per gallon");
    expect(html).toContain('<tr><td>Illinois<td class="num">43<td class="num">4.3<td class="num">$27');
    expect(html).toContain('<tr><td>Wyoming<td class="num">17<td class="num">1.7<td class="num">$10');
    expect(html).toContain('<tr class="tot"><th>Total<td class="num">100<td class="num">10.0<td class="num">$62<td class="pr"></table>');
    // never a stop's price
    expect(t(d.querySelector("div"))).toContain("At 10 miles per gallon and each state's weekly average, not any one stop's price.");
    // the default is a loaded truck's
    expect(MPG).toBe(6.5);
    expect(stripHtml(res, "A", "B", CFG, 1)).toContain("at 6.5 miles per gallon");
  });

  it("leaves a state with no weekly price out of the fuel dollars and says so", () => {
    const run = (code: string, from: number, to: number) => ({ code, from, to, hits: [] });
    const ak = { miles: 200, line: [], ring: [], outside: false, hits: 0, road: false, runs: [run("AK", 0, 200)] };
    const html = stripHtml(ak, "A", "B", CFG, 1);
    expect(html).not.toContain("rfuel");
    expect(html).toContain('<tr><td>Alaska<td class="num">200<td class="num">30.8<td class="num">No price');
    expect(html).toContain('<tr class="tot"><th>Total<td class="num">200<td class="num">30.8<td class="num">No price<td class="pr"></table>');
    const mixed = { ...ak, runs: [run("IL", 0, 100), run("AK", 105, 200)] };
    expect(stripHtml(mixed, "A", "B", CFG, 1, 10)).toContain("about <b>$64</b> at 10 miles per gallon, not counting 97 miles with no weekly price");
  });

  it("takes a truck's miles per gallon, 2 to 20, and nothing else", () => {
    expect(["6.5", " 7 ", "2", "20"].map(readMpg)).toEqual([6.5, 7, 2, 20]);
    expect(["", "0", "1.9", "21", "abc", "6,5"].map(readMpg)).toEqual([null, null, null, null, null, null]);
  });

  it("keeps the band at 25 miles", () => {
    expect(BAND_MI).toBe(25);
    const near = corridor(CHICAGO, CHEYENNE, [pt(0, "ta", ...along(400, 24.5))], []);
    const far = corridor(CHICAGO, CHEYENNE, [pt(0, "ta", ...along(400, -25.5))], []);
    expect(near.hits).toBe(1);
    expect(far.hits).toBe(0);
  });
});

describe("finding A and B", () => {
  const places = decodePlaces(
    placesPayload([
      { name: "Chicago", state: "IL", lat: 41.85, lon: -87.65 },
      { name: "Springfield", state: "IL", lat: 39.8, lon: -89.64 },
      { name: "Springfield", state: "MO", lat: 37.22, lon: -93.3 },
      { name: "Cheyenne", state: "WY", lat: 41.14, lon: -104.82 },
      { name: "Normal", state: "IL", lat: 40.51, lon: -88.99 },
      { name: "Bloomington", state: "IL", lat: 40.51, lon: -88.99 },
    ]),
  );

  it("decodes every place, two on the same spot included", () => {
    expect(places.label).toHaveLength(6);
    expect(places.label).toContain("Normal, IL");
    expect(places.label).toContain("Bloomington, IL");
  });

  it("matches a picked label, a start or a bare name, and no longer reads a typed lat, lon", () => {
    expect(findPlace("Chicago, IL", places)).toEqual({ label: "Chicago, IL", lat: 41.85, lon: -87.65 });
    expect(findPlace("  chicago, il ", places)).toMatchObject({ label: "Chicago, IL" });
    expect(findPlace("chicago", places)).toMatchObject({ label: "Chicago, IL" });
    expect(findPlace("chey", places)).toMatchObject({ label: "Cheyenne, WY" });
    expect(findPlace("Springfield, MO", places)).toMatchObject({ label: "Springfield, MO" });
    // a bare name in two states asks which, rather than picking the first state in the alphabet
    expect(findPlace("springfield", places)).toBe("Springfield, IL");
    expect(findPlace("Nowhere", places)).toBeNull();
    expect(findPlace("", places)).toBeNull();
    expect(findPlace("   ", places)).toBeNull();
    // typed coordinates were traded for the module's budget: they find nothing now, and never a wrong place
    expect(findPlace("41.878, -87.630", places)).toBeNull();
    expect(findPlace("41.878, -87.630", null)).toBeNull();
    expect(findPlace("48.85, 2.35", places)).toBeNull();
    // with no places list there is nothing to match
    expect(findPlace("Chicago, IL", null)).toBeNull();
  });

  it("reads a town and state typed without the comma, as phones type it", () => {
    expect(findPlace("chicago il", places)).toEqual({ label: "Chicago, IL", lat: 41.85, lon: -87.65 });
    expect(findPlace("Chicago IL", places)).toMatchObject({ label: "Chicago, IL" });
    expect(findPlace("  CHICAGO   IL ", places)).toMatchObject({ label: "Chicago, IL" });
    // the state settles a name two states share
    expect(findPlace("springfield mo", places)).toMatchObject({ label: "Springfield, MO" });
    expect(findPlace("springfield il", places)).toMatchObject({ label: "Springfield, IL" });
    // a state with no such town finds nothing rather than another state's
    expect(findPlace("cheyenne il", places)).toBeNull();
    expect(findPlace("normal zz", places)).toBeNull();
  });
});

describe("a route that goes the long way", () => {
  const run = (code: string, from: number, to: number) => ({ code, from, to, hits: [] });
  const trip = (miles: number, direct: number, ends: [number, number], road = true) => ({
    miles, line: [], ring: [], outside: false, hits: 0, road, direct, ends, runs: [run("IL", 0, miles)],
  });
  const t = (h: string) => parseHTML(`<div>${h}</div>`).document.querySelector("div")!.textContent!.replace(/\s+/g, " ");

  it("says so when the freight highways run far past the straight line", () => {
    expect([LONG_X, LONG_MI, END_MI]).toEqual([1.6, 30, 25]);
    // Las Vegas to Phoenix along the freight network: 543 miles for a 256 mile line
    expect(t(stripHtml(trip(543, 256, [2, 3]), "Las Vegas, NV", "Phoenix, AZ", CFG, 1))).toContain(
      "The freight highways go the long way here: 543 miles, against 256 in a straight line. The roads you take may be shorter, and their miles by state may differ.",
    );
    // an ordinary route, and a straight line, say nothing
    expect(stripHtml(trip(295, 250, [2, 3]), "A", "B", CFG, 1)).not.toContain("long way");
    // the edge: 1.6 times 256, plus 30, is 439.6
    expect(stripHtml(trip(439, 256, [2, 3]), "A", "B", CFG, 1)).not.toContain("long way");
    expect(stripHtml(trip(440, 256, [2, 3]), "A", "B", CFG, 1)).toContain("long way");
    expect(stripHtml(trip(543, 256, [0, 0], false), "A", "B", CFG, 1)).not.toContain("long way");
  });

  it("says so when a town is far from the nearest freight highway", () => {
    const h = t(stripHtml(trip(400, 380, [107, 3]), "Roswell, NM", "Dallas, TX", CFG, 1));
    expect(h).toContain("Roswell, NM is 107 miles from the nearest freight highway, so the line runs straight for that stretch.");
    expect(h).not.toContain("Dallas, TX is");
    expect(stripHtml(trip(400, 380, [25, 25]), "A", "B", CFG, 1)).not.toContain("nearest freight highway");
    expect(t(stripHtml(trip(400, 380, [3, 40]), "A", "B <x>", CFG, 1))).toContain("B <x> is 40 miles from");
    expect(stripHtml(trip(400, 380, [3, 40]), "A", "B <x>", CFG, 1)).toContain("B &lt;x&gt; is 40 miles");
  });

  it("measures the straight line and each town's stretch to the network", () => {
    const a: [number, number] = [41.88, -87.63], b: [number, number] = [39.1, -84.51];
    const res = corridor(a, b, [], [], [a, [41.6, -87.4], [39.3, -84.6], b]);
    expect(res.direct).toBeGreaterThan(240);
    expect(res.direct).toBeLessThan(260);
    expect(res.ends![0]).toBeGreaterThan(15);
    expect(res.ends![0]).toBeLessThan(25);
    expect(res.ends![1]).toBeLessThan(15);
    // a straight line has no stretches to a network
    expect(corridor(a, b, [], []).ends).toEqual([0, 0]);
  });
});

describe("the trip sheet: hours marks, share and print", () => {
  const stop = (i: number, n: string, k = "s") => ({ i, n, k }) as unknown as Pt;
  const run = (code: string, from: number, to: number, hits: [Pt, number][]) => ({ code, from, to, hits: hits.map(([p, at]) => ({ p, at })) });
  // 700 miles: Illinois to mile 300, then Indiana; truck stops at 120, 390 and 520, a scale at 545
  const res = {
    miles: 700, line: [], ring: [], outside: false, hits: 4, road: true,
    runs: [
      run("IL", 0, 300, [[stop(0, "Pilot, near I 55"), 120]]),
      run("IA", 301, 700, [[stop(1, "Love's, near I 80"), 390], [stop(2, "TA, near I 80"), 520], [stop(3, "Weigh station, near I 80", "w"), 545]]),
    ],
  };
  const doc = (h: string) => parseHTML(`<div>${h}</div>`).document;
  const t = (e: Element | null) => (e?.textContent ?? "").replace(/\s+/g, " ").trim();

  it("comes in three blocks in reading order, for two columns on a wide screen, and says the miles by state are for planning", () => {
    const h = stripHtml(res, "A", "B", CFG, 2, 6.5, 50);
    // the summary and prices; the miles, fuel and hours; then the places (map.astro sets them side by side on a wide screen)
    expect(h.match(/<div class="r\w">/g)).toEqual(['<div class="rx">', '<div class="r1">', '<div class="r2">', '<div class="r3">']);
    expect(h.endsWith("</table></div></div>")).toBe(true);
    const blocks = h.split(/<div class="r\d">/).slice(1);
    const heads = (b: string) => [...b.matchAll(/<h3 class="rh[^"]*">([^<]*)<\/h3>/g)].map((m) => m[1]);
    expect(blocks.map(heads)).toEqual([[], ["Miles and fuel by state", "State lines", "Hours of driving"], ["4 places along the route"]]);
    expect(blocks[0]).toMatch(/^<p class="rsum" tabindex="-1">/);
    expect(blocks[0]).toContain('<ul class="rp">');
    expect(blocks[0]).toContain("data-share=");
    expect(blocks[1]).toContain("A rough guide from your average speed");
    // right under the miles by state: they are for planning, and the driver's own records hold the real miles;
    // no filing claim, and no tax program named, anywhere a driver reads it
    expect(blocks[1]).toMatch(
      /^<h3 class="rh">Miles and fuel by state<\/h3><p class="fine">Miles by state along the main freight highways, for planning\. Your real miles come from your ELD or trip records\.<\/p><p class="fine">At 6\.5 miles per gallon/,
    );
    for (const b of [0, 1, 2] as const) expect(stripHtml(res, "A", "B", CFG, b)).not.toMatch(/IFTA|\bfile\b|filing/i);
    // the copy kept on the phone, and the sheet with no map, come in the same blocks
    for (const b of [0, 1] as const) expect(stripHtml(res, "A", "B", CFG, b)).toMatch(/^<div class="rx"><div class="r1"><p class="rsum"/);
  });

  it("reads the hours and a truck's average speed", () => {
    expect([MPH, HOURS]).toEqual([55, [8, 11]]);
    expect([5 + 1 / 3, 1.83, 2, 0.5, 0.02].map(hoursText)).toEqual(["5 hours 20 minutes", "1 hour 50 minutes", "2 hours", "30 minutes", "5 minutes"]);
    expect(["55", " 62 ", "20", "80"].map(readMph)).toEqual([55, 62, 20, 80]);
    expect(["", "19", "81", "fast", "5,5"].map(readMph)).toEqual([null, null, null, null, null]);
  });

  it("marks where 8 and 11 hours of driving fall, with the last truck stop before each", () => {
    const d = doc(stripHtml(res, "Chicago, IL", "Omaha, NE", CFG, 1, 6.5, 50));
    const all = t(d.querySelector("div"));
    expect(doc(stripHtml(res, "A", "B", CFG, 2, 6.5, 50)).querySelectorAll(".hrs .lk[data-i]")).toHaveLength(2);
    expect(all).toContain("About 14 hours of driving at 50 miles per hour.");
    expect(Array.from(d.querySelectorAll(".hrs li")).map(t)).toEqual([
      "8 hours at mile 400. Last truck stop on the map before it: Love's, near I 80, mile 390.",
      // the scale at 545 is not a truck stop
      "11 hours at mile 550. Last truck stop on the map before it: TA, near I 80, mile 520.",
    ]);
    expect(all).toContain("A rough guide from your average speed, not your log. Plan your own breaks and stops.");
  });

  it("puts each mark among the stops in mile order, under the state it falls in", () => {
    const h = stripHtml(res, "A", "B", CFG, 1, 6.5, 50);
    const rows = h.split('<table class="rs">')[1].split("<tr").slice(2).map((r) => r.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
    expect(rows).toEqual([
      "class=\"rg\"> Illinois: 1 place, miles 0 to 300, state tax 54.5¢",
      "> 120 Pilot, near I 55",
      "class=\"rg\"> Iowa: 3 places, miles 301 to 700, state tax 32.5¢",
      "> 390 Love's, near I 80",
      "class=\"hm\"> 400 8 hours of driving",
      "> 520 TA, near I 80",
      "> 545 Weigh station, near I 80",
      "class=\"hm\"> 550 11 hours of driving",
    ]);
  });

  it("marks nothing on a trip shorter than 8 hours, and says when no truck stop comes before a mark", () => {
    const short = stripHtml({ ...res, miles: 300 }, "A", "B", CFG, 1, 6.5, 50);
    expect(short).not.toContain('class="hrs"');
    expect(short).not.toContain('class="hm"');
    expect(t(doc(short).querySelector("div"))).toContain("About 6 hours of driving at 50 miles per hour.");
    const bare = { ...res, runs: [run("IL", 0, 700, [])] };
    expect(t(doc(stripHtml(bare, "A", "B", CFG, 1, 6.5, 50)).querySelector(".hrs li"))).toBe("8 hours at mile 400. No truck stop on the map before it.");
    // the default speed is 55
    expect(stripHtml(res, "A", "B", CFG, 1)).toContain("at 55 miles per hour");
  });

  it("gives the odometer a line for every state line, a state crossed back into included", () => {
    // Nashville to Chattanooga on I 24 dips into Georgia and comes back
    const back = { ...res, miles: 130, runs: [run("TN", 0, 118, []), run("GA", 119, 122, []), run("TN", 123, 130, [])] };
    const lines = stripHtml(back, "Nashville, TN", "Chattanooga, TN", { ...CFG, px: [...CFG.px, ["TN", "Tennessee", "$6.000", null, "", "", "27.0¢"], ["GA", "Georgia", "$6.000", null, "", "", "33.1¢"]] }, 1)
      .split('<table class="rf po">')[1];
    expect(lines.match(/<tr><td>[^<]*/g)!.map((x) => x.slice(8))).toEqual(["Start, Nashville, TN", "Tennessee to Georgia", "Georgia to Tennessee", "End, Chattanooga, TN"]);
  });

  it("shares no fuel cost without saying which miles it leaves out", () => {
    const run2 = (code: string, from: number, to: number) => ({ code, from, to, hits: [] });
    const mixed = { miles: 200, line: [], ring: [], outside: false, hits: 0, road: false, runs: [run2("IL", 0, 100), run2("AK", 105, 200)] };
    const d = doc(stripHtml(mixed, "A", "B", CFG, 1, 10));
    expect(d.querySelector("[data-share]")!.getAttribute("data-share")).toMatch(/at 10 miles per gallon and each state's weekly average for the week of [^,]+, \d{4}, not counting 97 miles with no weekly price\.$/);
    // a straight line's hours say they are from the straight line, and it has no marks, as it can't be driven mile for mile
    expect(t(d.querySelector("div"))).toContain("of driving at 55 miles per hour, from the straight line, so longer on the road.");
    const line = stripHtml({ ...res, road: false }, "A", "B", CFG, 1, 6.5, 50);
    expect(line).not.toContain('class="hrs"');
    expect(line).not.toContain('class="hm"');
    expect(t(doc(stripHtml(res, "A", "B", CFG, 1)).querySelector("div"))).not.toContain("from the straight line");
  });

  it("shares the trip as a link and one sentence, and prints blank columns to fill in", () => {
    const d = doc(stripHtml(res, 'St. Louis, MO', 'Fort "Worth", TX', CFG, 2, 10, 50));
    const s = d.querySelector("[data-share]")!;
    expect(t(s)).toBe("Share this trip");
    expect(s.getAttribute("data-u")).toBe("#" + encodeURIComponent('St. Louis, MO|Fort "Worth", TX'));
    expect(s.getAttribute("data-share")).toMatch(/^St\. Louis, MO to Fort "Worth", TX: 700 miles on freight highways, about 70\.0 gallons of diesel, about \$\d+ at 10 miles per gallon and each state's weekly average for the week of /);
    expect(s.getAttribute("data-share")).not.toMatch(/[–—]|\s-\s/);
    expect(t(d.querySelector("[data-print]"))).toBe("Print trip sheet");
    expect(t(d.querySelector("[data-clr]"))).toBe("Show every stop");
    // the sheet's columns: a heading each and a blank cell for every state and the total
    // (read from the markup: its end tags are left out as HTML allows, which linkedom can't nest)
    const sheet = stripHtml(res, "A", "B", CFG, 2, 10, 50);
    expect(sheet).toContain('<th class="num">Fuel<th class="pr">Fuel bought, gallons<tbody>');
    // a fuel bought blank for each state and the total
    expect(sheet.split('<table class="rf po">')[0].match(/<td class="pr"><(tr|\/table)/g)).toHaveLength(3);
    // and the odometer at the start, at each state line in road order, and at the end
    const lines = sheet.split('<table class="rf po">')[1].split("</table>")[0];
    expect(lines.match(/<tr><td>[^<]*<td class="num">\d+<td class="pr">/g)).toEqual([
      '<tr><td>Start, A<td class="num">0<td class="pr">',
      '<tr><td>Illinois to Iowa<td class="num">301<td class="pr">',
      '<tr><td>End, B<td class="num">700<td class="pr">',
    ]);
    expect(sheet).toContain('<h3 class="rh po">State lines</h3>');
    // with no map, share and print stay, Show every stop goes
    const noMap = doc(stripHtml(res, "A", "B", CFG, 1));
    expect(noMap.querySelectorAll("[data-share], [data-print]")).toHaveLength(2);
    expect(noMap.querySelector("[data-clr]")).toBeNull();
    // a map page from before the button levels passes true, and keeps Show every stop
    expect(doc(stripHtml(res, "A", "B", CFG, true as unknown as 2)).querySelector("[data-clr]")).not.toBeNull();
    // the copy kept on the phone, shown when the script behind them may not have come, has none
    const kept = doc(stripHtml(res, "A", "B", CFG, 0));
    expect(kept.querySelector("button, .racts")).toBeNull();
    expect(t(kept.querySelector(".rsum"))).toBe("A to B, 700 miles on freight highways");
  });

  it("shares the link and the sentence, copies them where the phone can't share, and prints", async () => {
    const said: string[] = [];
    const page = (nav: any) => {
      const w = { navigator: nav, location: { href: "https://x.test/map/#old" }, printed: 0, print() { this.printed++; } };
      return { w, click: acts(w, (s) => said.push(s)) };
    };
    const d = doc(stripHtml(res, "A", "B", CFG, 2));
    const on = (sel: string) => ({ target: d.querySelector(sel) }) as unknown as Event;
    const shared: any[] = [];
    const a = page({ share: async (x: any) => shared.push(x) });
    await a.click(on("[data-share]"));
    expect(shared).toEqual([{ text: d.querySelector("[data-share]")!.getAttribute("data-share"), url: "https://x.test/map/#A%7CB" }]);
    a.click(on("[data-print]"));
    expect(a.w.printed).toBe(1);
    // a driver who closes the share sheet hears nothing
    await page({ share: async () => { throw Object.assign(new Error(), { name: "AbortError" }); } }).click(on("[data-share]"));
    expect(said).toEqual([]);
    const copied: string[] = [];
    await page({ clipboard: { writeText: async (x: string) => copied.push(x) } }).click(on("[data-share]"));
    expect(copied[0]).toMatch(/^A to B: 700 miles .* https:\/\/x\.test\/map\/#A%7CB$/);
    expect(said).toEqual(["Copied the trip and its link."]);
    await page({ clipboard: { writeText: async () => { throw new Error("blocked"); } } }).click(on("[data-share]"));
    expect(said[1]).toBe("Copy the trip's link: https://x.test/map/#A%7CB");
  });
});

describe("reading a town the way drivers type it", () => {
  const list = (labels: string[]): Places => ({ label: labels, lat: labels.map((_, i) => 30 + i), lon: labels.map((_, i) => -90 - i) });
  const pl = list([
    "St. Louis, MO", "Saint Louis Park, MN", "Saint Paul, MN", "Saint Cloud, MN", "Fort Worth, TX", "Dallas, TX", "New York City, NY", "Missouri City, TX",
    "Texas City, TX", "Iowa City, IA", "Delaware, OH", "Washington, DC", "Columbus, GA", "Columbus, OH", "Charleston, WV", "Charleston, SC",
    "St. Charles, MD", "Saint Charles, MD", "Kansas City, KS", "Kansas City, MO", "Mount Vernon, NY", "Virginia Beach, VA",
    "Rocky Mount, NC", "West New York, NJ", "Santa Fe, NM", "Sioux City, IA", "Sioux Falls, SD", "Akron, OH", "Wyoming, MI",
    "O'Fallon, MO", "Winston-Salem, NC", "Denver, CO",
  ]);
  const ST = [["MO", "Missouri"], ["MN", "Minnesota"], ["TX", "Texas"], ["NY", "New York"], ["IA", "Iowa"], ["OH", "Ohio"], ["DC", "District of Columbia"],
    ["GA", "Georgia"], ["WV", "West Virginia"], ["VA", "Virginia"], ["SC", "South Carolina"], ["MD", "Maryland"], ["KS", "Kansas"], ["DE", "Delaware"],
    ["NC", "North Carolina"], ["NJ", "New Jersey"], ["NM", "New Mexico"], ["SD", "South Dakota"], ["AK", "Alaska"], ["WY", "Wyoming"], ["MT", "Montana"],
    ["CO", "Colorado"], ["WA", "Washington"]];
  const got = (q: string) => {
    const r = findPlace(q, pl, ST);
    return r && typeof r == "object" ? r.label : r;
  };

  it("reads St and Saint, Ft and Fort, Mt and Mount, with or without a period, both ways", () => {
    for (const q of ["St Louis, MO", "St. Louis MO", "saint louis", "st louis", "Saint Louis, Missouri"]) expect(got(q), q).toBe("St. Louis, MO");
    expect(got("St Paul, MN")).toBe("Saint Paul, MN");
    expect(got("Ft Worth, TX")).toBe("Fort Worth, TX");
    expect(got("Mt Vernon NY")).toBe("Mount Vernon, NY");
    // a town the list has longer is its own place, not St. Louis
    expect(got("Saint Louis Park")).toBe("Saint Louis Park, MN");
    // one town listed twice is one place
    expect(got("St Charles, MD")).toBe("St. Charles, MD");
  });

  it("reads a state written out, the longest name first", () => {
    expect(got("Dallas, Texas")).toBe("Dallas, TX");
    expect(got("dallas texas")).toBe("Dallas, TX");
    expect(got("Charleston West Virginia")).toBe("Charleston, WV");
    expect(got("Charleston, South Carolina")).toBe("Charleston, SC");
    expect(got("kansas city missouri")).toBe("Kansas City, MO");
    expect(got("Virginia Beach")).toBe("Virginia Beach, VA");
  });

  it("finds New York City as New York, and never turns a state's name into a town", () => {
    expect(got("New York, NY")).toBe("New York City, NY");
    expect(got("new york")).toBe("New York City, NY");
    // these silently became the wrong town, with a confident fuel cost; a state's code alone too ("AK" was Akron, OH)
    for (const q of ["Missouri", "Texas", "Iowa", "Kansas", "west virginia", "AK", "ak", "TX"]) expect(got(q), q).toBeNull();
    // a town called just that asks, as the driver may mean the state
    expect(got("Delaware")).toBe("Delaware, OH");
    expect(typeof findPlace("Delaware", pl, ST)).toBe("string");
    expect(typeof findPlace("Wyoming", pl, ST)).toBe("string");
    expect(typeof findPlace("Washington", pl, ST)).toBe("string");
    // and the town itself is still found by its own name and state
    expect(findPlace("Akron", pl, ST)).toMatchObject({ label: "Akron, OH" });
    expect(findPlace("Wyoming, MI", pl, ST)).toMatchObject({ label: "Wyoming, MI" });
  });

  it("asks which when a name or a start fits several places, and never picks one silently", () => {
    expect(got("Columbus")).toBe("Columbus, GA");
    expect(got("kansas city")).toBe("Kansas City, KS");
    expect(got("Charleston")).toBe("Charleston, WV");
    // a start that fits one place is that place; several with a state given find nothing rather than the first
    expect(findPlace("fort w", pl, ST)).toMatchObject({ label: "Fort Worth, TX" });
    // a state given, and several places in it starting with the text, asks too
    expect(got("saint, mn")).toBe("Saint Louis Park, MN");
    expect(got("saint")).toBe("St. Louis, MO");
    // a start that fits an X City and another place asks too
    expect(typeof findPlace("Sioux", pl, ST)).toBe("string");
  });

  it("reads a whole town name that ends like a state as the town", () => {
    // "Rocky Mount" isn't Rocky in Montana, nor "West New York" West in New York, nor "Santa Fe" a town Santa in a state FE
    expect(findPlace("Rocky Mount", pl, ST)).toMatchObject({ label: "Rocky Mount, NC" });
    expect(findPlace("rocky mount nc", pl, ST)).toMatchObject({ label: "Rocky Mount, NC" });
    expect(findPlace("West New York", pl, ST)).toMatchObject({ label: "West New York, NJ" });
    expect(findPlace("West New York, New Jersey", pl, ST)).toMatchObject({ label: "West New York, NJ" });
    expect(findPlace("Santa Fe", pl, ST)).toMatchObject({ label: "Santa Fe, NM" });
  });

  it("reads a trailing comma, a curly apostrophe and a hyphen typed as a space", () => {
    expect(findPlace("Denver,", pl, ST)).toMatchObject({ label: "Denver, CO" });
    expect(findPlace("Denver, ", pl, ST)).toMatchObject({ label: "Denver, CO" });
    expect(typeof findPlace("Columbus,", pl, ST)).toBe("string");
    expect(findPlace("O’Fallon, MO", pl, ST)).toMatchObject({ label: "O'Fallon, MO" });
    expect(findPlace("Winston Salem", pl, ST)).toMatchObject({ label: "Winston-Salem, NC" });
    // a start with a state, as the question asks for, finds or asks rather than nothing
    expect(findPlace("Sioux, IA", pl, ST)).toMatchObject({ label: "Sioux City, IA" });
  });
});

describe("the list's rows and the popups", () => {
  const points: MapPoint[] = [
    { kind: "s", filter: "ta", lat: 41.123456, lon: -87.98765, name: "TA <Joliet> & \"Co\"", type: "TA", state: "IL", sources: "o", dir: null, chain: "ta" },
    { kind: "w", filter: "w", lat: 41.3, lon: -95.8, name: "Weigh station, I 80 westbound", type: "Weigh station", state: "IA", sources: "nf", dir: "westbound", chain: null },
    { kind: "v", filter: "v", lat: 41.5, lon: -90.5, name: "Love's shop", type: "Repair and lube", state: "IL", sources: "f", dir: null, chain: "loves" },
    { kind: "w", filter: "w", lat: 44, lon: -100, name: "Weigh station", type: "Weigh station", state: null, sources: "o", dir: null, chain: null },
  ];
  const d = parseHTML(`<table><tbody>${rowsHtml(points)}</tbody></table>`).document;
  const rows = Array.from(d.querySelectorAll("tr")) as unknown as HTMLTableRowElement[];
  const pts = rows.map(readRow);

  it("round trips every point through the build's row and back", () => {
    expect(pts).toHaveLength(4);
    expect(pts[0]).toMatchObject({ i: 0, f: "ta", k: "s", lat: 41.1235, lon: -87.9876, n: 'TA <Joliet> & "Co"', t: "TA", st: "IL", s: "o", c: "ta" });
    expect(pts[1]).toMatchObject({ k: "w", s: "nf", d: "w", c: "" });
    expect(pts[2]).toMatchObject({ k: "v", s: "f", c: "loves" });
    expect(pts[3]).toMatchObject({ st: "", d: "" });
  });

  it("gives a truck stop its region's weekly average, plainly not its own price, and its chain's website; a scale its direction", () => {
    const stop = popupHtml(pts[0], CFG);
    expect(stop).toContain("<b>TA &lt;Joliet&gt; &amp; &quot;Co&quot;</b>");
    expect(stop).toContain("TA truck stop in IL");
    // the price is the region's, and says it is not this stop's
    expect(stop).toContain(`<a href="/state/il/">Illinois's region averages $6.250</a> this week, not this stop's price.`);
    expect(stop).toContain(`<a class="btn" href="${CHAINS.find((c) => c.key === "ta")!.locator}">TA website</a>`);
    expect(stop).toContain(`<button class="btn" data-close>Close</button>`);
    // every popup opens its pin in the phone's maps app, a search, never directions
    expect(stop).toContain(`<a class="btn" href="https://www.google.com/maps/search/?api=1&query=${pts[0].lat},${pts[0].lon}">Open in Maps</a>`);
    // the source and licence line lives in Map credits now
    expect(stop).not.toMatch(/Sources?:/);
    const scale = popupHtml(pts[1], CFG);
    expect(scale).toContain("Weigh station in IA");
    expect(scale).toContain("<p>For westbound traffic");
    // a scale links only to its pin in a maps app
    expect(scale.match(/href="([^"]+)"/g)).toEqual([`href="https://www.google.com/maps/search/?api=1&query=${pts[1].lat},${pts[1].lon}"`]);
    expect(scale).toContain(">Open in Maps</a>");
    expect(scale).not.toContain("averages");
    // a scale with no direction says nothing about one, and one with no state names none
    const bare = popupHtml(pts[3], CFG);
    expect(bare).not.toMatch(/bound|Direction/);
    expect(bare).not.toMatch(/ in [A-Z]{2}\b/);
    // a repair shop links its chain's website but quotes no fuel price
    const shop = popupHtml(pts[2], CFG);
    expect(shop).toContain("Repair and lube in IL");
    expect(shop).toContain("Love's website</a>");
    expect(shop).not.toContain("averages");
    // a truck stop in a state with no weekly price quotes none
    const ak = popupHtml({ ...pts[0], st: "AK" }, CFG);
    expect(ak).toContain("TA truck stop in AK");
    expect(ak).not.toMatch(/averages|\$\d/);
    for (const p of [...pts, { ...pts[0], st: "AK" }]) {
      const h = popupHtml(p, CFG);
      expect(h).not.toMatch(/[–—]|\s-\s/);
      expect(h).not.toMatch(/[▲▼▴▾△▽◆⬆⬇↑↓→←‹›✓]/);
      expect(h).not.toMatch(/cheapest/i);
      // no colour in a popup: nothing there is a change over time
      expect(h).not.toMatch(/class="(up|down)"/);
    }
  });

  it("names a place by the highway beside it, in the list, the popup and the trip", () => {
    const near: MapPoint[] = [
      { kind: "s", filter: "pilot", lat: 39.95, lon: -82.9, name: "Pilot", type: "Pilot", state: "OH", sources: "o", dir: null, chain: "pilot", highway: "I 70, interstate" },
      { kind: "w", filter: "w", lat: 39.6, lon: -83.1, name: "Weigh station", type: "Weigh station", state: "OH", sources: "o", dir: "southbound", chain: null, highway: "I 71, interstate" },
      { kind: "v", filter: "v", lat: 40.0, lon: -83.0, name: "Love's shop", type: "Repair and lube", state: "OH", sources: "f", dir: null, chain: "loves", highway: "US 30, not an interstate" },
      { kind: "s", filter: "ta", lat: 41.0, lon: -84.0, name: "TA", type: "TA", state: "OH", sources: "o", dir: null, chain: "ta" },
    ];
    const html = rowsHtml(near);
    // the highway is in the name cell only, not in a data attribute the script would have to read
    expect(html).not.toContain("data-h");
    const dd = parseHTML(`<table><tbody>${html}</tbody></table>`).document;
    const got = (Array.from(dd.querySelectorAll("tr")) as unknown as HTMLTableRowElement[]).map(readRow);
    expect(got.map((p) => p.n)).toEqual(["Pilot, near I 70", "Weigh station, near I 71", "Love's shop, near US 30", "TA"]);
    expect(popupHtml(got[0], CFG)).toContain("<b>Pilot, near I 70</b>");
    expect(popupHtml(got[1], CFG)).toContain("<b>Weigh station, near I 71</b>");
    expect(popupHtml(got[1], CFG)).toContain("For southbound traffic");
    expect(popupHtml(got[3], CFG)).toContain("<b>TA</b>");
    // and the trip's table print the same name
    const trip = stripHtml(corridor([39.95, -83.5], [39.95, -82.3], got, []), "A", "B", CFG, 1);
    expect(trip).toContain("<td>Pilot, near I 70");
    for (const p of got) expect(p.n).not.toMatch(/[–—]|\s-\s|,$/);
  });

  it("escapes what it prints", () => {
    expect(esc(`<a href="x">&</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;");
  });
});

describe("the markers", () => {
  it("grow with the zoom, big enough for the chain's letter from zoom 6, stops over scales over service squares", () => {
    for (const z of [3, 5, 7, 10]) {
      expect(radius("s", z)).toBeGreaterThan(radius("w", z));
      expect(radius("w", z)).toBeGreaterThan(radius("v", z));
    }
    // the letter is drawn at a radius of 8 or more, which a stop reaches at zoom 6, where a state fits a phone
    expect(radius("s", 5.75)).toBeLessThan(8);
    expect(radius("s", 6)).toBe(8);
    expect(radius("s", 16)).toBe(8);
    expect(radius("w", 6)).toBeLessThan(8);
    expect(radius("s", 3)).toBeLessThan(radius("s", 5));
  });
});
