// Checks on the pages the build writes, where every part has come together.
// The paper terminal has no icons and no arrows: a change carries its sign
// or its words, and its colour repeats them. So, on every page: no typed
// direction glyph and no other mark (not even ‹ or ✓), no glyph or sprite
// markup left over, nothing drawn but the charts and the sparklines, every
// <use> finds its line on the same page, every coloured change starts with
// its sign or its direction word, no dashes as punctuation, nothing loaded
// from anywhere else, media queries older phones can read, the one row
// phone header and the short footer with its link row. Then the home page
// and the state pages are checked against the data and the phone layout in
// the mobile plan, and against their size budgets. It builds the site from
// data/ into tmp/dist-test once (a few seconds), and once more the way
// Vercel builds it for production (VERCEL_ENV=production, which adds the
// analytics script) into tmp/dist-test-prod, since that is the page that
// ships and its budget is the one that counts. DAILYFUEL_BUILT_DIR and
// DAILYFUEL_BUILT_PROD_DIR name existing builds instead.
//
// The road sign checks that were here (every arrow an icon, the sprite on
// every page, the map chips) went with that design. There are no arrows to
// check now, and the check is that none crept back.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { parseHTML } from "linkedom";
import { beforeAll, describe, expect, it } from "vitest";
import { changeWords, diffWords, formatMove, formatPrice, formatQuote, signedCents, toMills } from "./format.ts";
import { pctOf, regionMates } from "./copy.ts";
import { DOE_LINE } from "./doe.ts";
import { LATE_TEXT } from "./release.ts";
import { NEIGHBORS } from "./neighbors.ts";
import { REGION_NAMES, REPO_URL, getSite } from "./site.ts";
import { BASE_ERROR, MPG_ERROR, readBase, readMpg, surcharge, SURCHARGE_SERIES, SURCHARGE_WEEKS } from "./surcharge.ts";
import { formatDate, formatShortDate } from "./dates.ts";
import { moveClass } from "./bins.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
let dist = process.env.DAILYFUEL_BUILT_DIR ? resolve(ROOT, process.env.DAILYFUEL_BUILT_DIR) : "";
// the production build: with an existing plain build named, only an existing production build counts
let prod = process.env.DAILYFUEL_BUILT_PROD_DIR ? resolve(ROOT, process.env.DAILYFUEL_BUILT_PROD_DIR) : "";

function build(outDir: string, extra: Record<string, string>): void {
  rmSync(outDir, { recursive: true, force: true });
  // a plain build, without the test runner's environment
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("VITEST") && k !== "NODE_ENV" && k !== "TEST"));
  execFileSync(process.execPath, [resolve(ROOT, "node_modules/astro/bin/astro.mjs"), "build", "--outDir", outDir, "--silent"], {
    cwd: ROOT,
    env: { ...env, ...extra },
    stdio: "pipe",
  });
}

beforeAll(() => {
  if (dist) return;
  dist = resolve(ROOT, "tmp/dist-test");
  build(dist, { VERCEL_ENV: "" });
  prod = resolve(ROOT, "tmp/dist-test-prod");
  build(prod, { VERCEL_ENV: "production" });
}, 180_000);

const PAGES = {
  home: "index.html",
  ohio: "state/oh/index.html",
  california: "state/ca/index.html",
  dc: "state/dc/index.html",
  minnesota: "state/mn/index.html",
  tennessee: "state/tn/index.html",
  alaska: "state/ak/index.html",
  about: "about/index.html",
  surcharge: "surcharge/index.html",
  tuesday: "tuesday/index.html",
  missing: "404.html",
} as const;

const html = (file: string) => readFileSync(resolve(dist, file), "utf8");
const doc = (file: string) => parseHTML(html(file)).document;
const gz = (s: string) => gzipSync(s, { level: 9 }).length;
const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
/** The inline scripts on a page, joined, the way the budget counts them. */
const inlineScripts = (page: string) =>
  [...page.matchAll(/<script(?![^>]*type="application\/(?:ld\+)?json")[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

/** A stand in for the phone's localStorage that records every write. */
function fakeStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const writes: string[] = [];
  return {
    data,
    writes,
    store: {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => {
        writes.push(`${k}=${v}`);
        data.set(k, v);
      },
      removeItem: (k: string) => {
        writes.push(`-${k}`);
        data.delete(k);
      },
    },
  };
}

/** Runs one of a page's own inline scripts against its parsed document, with a fake store and location. */
function runInline(script: string, d: Document, store: unknown) {
  const location = { href: "", reloads: 0, reload() { this.reloads += 1; } };
  new Function("document", "window", "addEventListener", "location", script)(d, { localStorage: store }, () => {}, location);
  return location;
}

const TYPED_ARROWS = /[▲▼●▴▾△▽◆⬆⬇↑↓→←]/;
// Every arrow, geometric shape, dingbat and angle quote a page could type.
// None is allowed: the ‹ on the "All states" link and the ✓ on the MY STATE
// marker went with the phone redesign, and your state's row is marked by its
// shade and weight alone.
const MARKS = /[‹›←-⇿─-➿⬀-⯿]/g;
const ALLOWED_MARKS = "";
const DASH = /[–—]| - /;
const WEEKDAY_DATE = String.raw`(Mon|Tue|Wed|Thu|Fri), [A-Z][a-z]{2} \d{1,2}`;
const NEW_PRICES = new RegExp(String.raw`^(New prices ${WEEKDAY_DATE}\.|New prices are late\.)$`);

describe("built pages", () => {
  const site = getSite();

  for (const [name, file] of Object.entries(PAGES)) {
    it(`has no typed direction glyph, icon or sprite anywhere in ${name}`, () => {
      const page = html(file);
      expect(page.length).toBeGreaterThan(1000);
      const hit = TYPED_ARROWS.exec(page);
      expect(hit ? page.slice(Math.max(0, hit.index - 80), hit.index + 20) : null).toBeNull();
      for (const m of page.matchAll(MARKS)) {
        expect(ALLOWED_MARKS, page.slice(Math.max(0, m.index - 60), m.index + 20)).toContain(m[0]);
      }
      const d = doc(file);
      expect(d.querySelector("svg.glyph, .arrow-sprite, symbol[id^='arrow-'], svg.icon")).toBeNull();
      expect(d.querySelector("img, .glyph, .icon, [data-map], .us-map, .ar")).toBeNull();
    });

    it(`draws nothing but the charts and the sparklines in ${name}`, () => {
      const d = doc(file);
      for (const svg of Array.from(d.querySelectorAll("svg"))) {
        const cls = svg.getAttribute("class") ?? "";
        const inPlot = Boolean(svg.closest(".pa"));
        expect(inPlot || cls === "spk" || cls === "sprite", svg.outerHTML.slice(0, 80)).toBe(true);
      }
    });

    it(`points every <use> at a line on ${name} itself`, () => {
      const d = doc(file);
      const ids = Array.from(d.querySelectorAll("[id]")).map((e) => e.getAttribute("id"));
      expect(new Set(ids).size).toBe(ids.length);
      for (const use of Array.from(d.querySelectorAll("use"))) {
        const ref = use.getAttribute("href") ?? "";
        expect(ref).toMatch(/^#spk-/);
        expect(ids, ref).toContain(ref.slice(1));
      }
    });

    it(`uses no dash as punctuation in what ${name} shows`, () => {
      const d = doc(file);
      const words = text(d.querySelector("header")) + " " + text(d.querySelector("main")) + " " + text(d.querySelector("footer"));
      expect(words).not.toMatch(/[–—]/);
      expect(words).not.toMatch(/\s-\s/);
      for (const el of Array.from(d.querySelectorAll("main p, main h1, main h2, main dt, main dd, main th, main td, main li, main summary, main label, main option, footer p"))) {
        expect(text(el), text(el)).not.toMatch(DASH);
      }
      for (const el of Array.from(d.querySelectorAll("[aria-label], [placeholder], [data-text], [data-late], title, meta[name='description']"))) {
        const t = ["aria-label", "content", "placeholder", "data-text", "data-late"].map((a) => el.getAttribute(a) ?? "").join(" ") + (el.tagName === "TITLE" ? ` ${el.textContent}` : "");
        expect(t).not.toMatch(TYPED_ARROWS);
        expect(t, t).not.toMatch(DASH);
      }
    });

    it(`starts every coloured change on ${name} with its sign or its direction word`, () => {
      const d = doc(file);
      for (const el of Array.from(d.querySelectorAll(".up, .down"))) {
        const t = text(el);
        if (!t) continue; // an empty readout slot
        expect(t, t).toMatch(el.classList.contains("up") ? /^(\+|Up )[\d$]/ : /^(−|Down )[\d$]/);
      }
    });

    it(`loads nothing from anywhere else on ${name}, and no analytics outside Vercel production`, () => {
      const d = doc(file);
      expect(Array.from(d.querySelectorAll("script[src]")).map((s) => s.getAttribute("src"))).toEqual([]);
      expect(Array.from(d.querySelectorAll("link[rel='stylesheet'], link[rel='preload']"))).toEqual([]);
      const page = html(file);
      expect(page).not.toContain("_vercel/insights");
      // what the browser fetches: scripts, sheets, preloads, connections and images (a
      // canonical link and the footer's links are addresses, not requests)
      for (const m of page.matchAll(/<(?:script|img|iframe|source|video|audio)[^>]*\ssrcs?e?t?="([^"]+)"|<link[^>]*rel="(?:stylesheet|preload|modulepreload|prefetch|preconnect|dns-prefetch|icon)"[^>]*\shref="([^"]+)"/g)) {
        expect(m[1] ?? m[2], m[0]).not.toMatch(/^(https?:)?\/\//);
      }
      expect(page).not.toMatch(/@import|url\((https?:)?\/\//);
      // AAA's site may be linked to, in the state page's fold, but never fetched
      expect(page).not.toMatch(/(?:src|srcset|action)="[^"]*aaa\.com|fetch\([^)]*aaa\.com/);
    });

    it(`keeps every media query in a form older phones read on ${name}`, () => {
      const page = html(file);
      // iOS before 16.4 and Chrome before 104 skip range syntax, and with it every phone rule
      expect(page).not.toMatch(/\((?:width|height)\s*[<>]/);
      expect(page).toMatch(/max-width:\s*479px/);
      expect(page).toContain("-webkit-text-size-adjust:100%");
    });

    it(`registers the offline copy and puts no maps app link in the page itself on ${name}`, () => {
      const page = html(file);
      // the owner approved a copy of each page opened, for no signal; the footer says so
      expect(page).toContain('navigator.serviceWorker.register("/sw.js")');
      expect(page).toContain("a copy of the pages you open, for when there is no signal");
      // Open in Maps lives only in the map's popups, built by the script, never as a link in the page
      expect(page).not.toMatch(/href="[^"]*(google\.[a-z.]+\/maps|maps\.google|maps\.apple|waze\.com)/);
    });

    it(`names all four places in the header on ${name}, and keeps the phone header in one row: wordmark, the next place to go, and Night`, () => {
      const d = doc(file);
      const top = d.querySelector("header.top")!;
      const brand = top.querySelector("a.brand")!;
      expect(brand.getAttribute("href")).toBe("/");
      expect(text(brand)).toBe("DailyFuel");
      // who it is for, in the masthead (wide screens; the home page says it on a phone)
      expect(text(top.querySelector(".tl"))).toBe(site.mode === "aaa+eia" ? "Daily diesel prices for truck drivers" : "Weekly diesel prices for truck drivers");
      // at a desk: every place, then Share where the page has a number, then Night
      const places = Array.from(top.querySelectorAll(".right > nav.nav > a.btn"));
      expect(places.map((a) => [text(a), a.getAttribute("href")])).toEqual([["Prices", "/"], ["Map", "/map/"], ["Surcharge", "/surcharge/"], ["About", "/about/"]]);
      const controls = Array.from(top.querySelectorAll(".right > nav > a.btn, .right > .share button, .right > button")).map(text);
      const shares = file === PAGES.home || file.startsWith("state/");
      expect(controls).toEqual(["Prices", "Map", "Surcharge", "About", ...(shares ? ["Share"] : []), "Night"]);
      // the page you are on says so, and only that one
      const current = ({ [PAGES.home]: "Prices", [PAGES.about]: "About", [PAGES.surcharge]: "Surcharge" } as Record<string, string>)[file] ?? null;
      expect(places.filter((a) => a.getAttribute("aria-current") === "page").map(text)).toEqual(current ? [current] : []);
      expect(places.filter((a) => a.hasAttribute("aria-current") && a.getAttribute("aria-current") !== "page")).toEqual([]);
      // on a phone, a phone on its side, a tablet or half a laptop's screen (the "dt" ones go under 800px)
      // the controls are the same as before: Map, and Prices where there is no Share; so the header keeps
      // its two rows there, with Night never alone on a third
      const phone = places.filter((a) => !a.classList.contains("dt")).map(text);
      expect(phone).toEqual(shares ? ["Map"] : ["Prices", "Map"]);
      const css = Array.from(d.querySelectorAll("style")).map((s) => s.textContent).join("\n");
      expect(css).toMatch(/@media \(max-width: ?799px\)\{\.top \.dt\{display:none\}\}/);
      // the theme button names what a tap does and is never filled
      const theme = top.querySelector("[data-theme-toggle]")!;
      expect(theme.classList.contains("on")).toBe(false);
      expect(theme.hasAttribute("aria-pressed")).toBe(false);
      // the week tag (wide screens only) says new prices the same way the page does
      const wk = top.querySelector(".wk [data-next-release]");
      if (wk) {
        expect(wk.getAttribute("data-late")).toBe("new prices are late");
        expect(text(wk)).toMatch(new RegExp(String.raw`^(new prices ${WEEKDAY_DATE}|new prices are late)$`));
      }
    });

    it(`ends ${name} with the short footer and its link row`, () => {
      const d = doc(file);
      const ps = Array.from(d.querySelectorAll("footer.foot p"));
      expect(ps).toHaveLength(4);
      if (site.weekly) {
        expect(text(ps[0])).toMatch(new RegExp(String.raw`^Prices: U\.S\. Energy Information Administration weekly survey(, released [A-Z][a-z]{2} \d{1,2}, \d{4})?\. (New prices ${WEEKDAY_DATE}\.|New prices are late\.)`));
        const next = ps[0].querySelector("[data-next-release]")!;
        expect(next.getAttribute("data-late")).toBe(LATE_TEXT);
      }
      if (site.tax) expect(text(ps[0])).toMatch(new RegExp(String.raw` Tax: Federal Highway Administration, ${site.tax.reporting_period}\.$`));
      expect(text(ps[1])).toBe("Prices include federal and state tax.");
      expect(text(ps[2]).startsWith("No ads, no cookies, no accounts. This device keeps only the state you save, your day or night choice, your truck's miles per gallon and average speed, your last trip, your fuel surcharge base price and miles per gallon, and a copy of the pages you open, for when there is no signal.")).toBe(true);
      // the next step is at the bottom of every page
      const row = ps[3];
      expect(row.getAttribute("class")).toBe("flinks");
      const compact = file === PAGES.about;
      const links = Array.from(row.querySelectorAll("a")).map((a) => [text(a), a.getAttribute("href")]);
      expect(links).toEqual([
        ["All states", "/#states"],
        ["Truck stop map", "/map/"],
        ["Fuel surcharge", "/surcharge/"],
        ...(compact ? [] : [["Where the numbers come from", "/about/"]]),
        ["Code on GitHub", REPO_URL],
      ]);
      expect(text(row)).toBe(links.map((l) => l[0]).join(" · "));
      // the region and Alaska sentences it repeated are gone
      expect(text(d.querySelector("footer"))).not.toMatch(/Sources\.|Alaska|Hawaii|region/);
    });

    it(`says new prices one way on ${name}, with no old release words left`, () => {
      const page = html(file);
      expect(page).not.toMatch(/Next release|Next print|next update is late|The next release is late|Next EIA release/);
      // tax is in the pump price, never "on top" of it
      expect(page).not.toMatch(/on top of it|on top\b/);
      for (const el of Array.from(doc(file).querySelectorAll("main [data-next-release], footer [data-next-release]"))) {
        expect(el.getAttribute("data-late")).toBe(LATE_TEXT);
        expect(text(el)).toMatch(NEW_PRICES);
      }
    });
  }

  it("sends a picked state without JS to its page through vercel.json, and every old list address to the picker", () => {
    const config = JSON.parse(readFileSync(resolve(ROOT, "vercel.json"), "utf8")) as {
      redirects: { source: string; destination: string; permanent: boolean; has?: { type: string; key: string; value: string }[] }[];
    };
    const d = doc(PAGES.home);
    // what /go?s=xx resolves to: the first redirect for /go whose query test passes
    const resolveGo = (query: Record<string, string>) => {
      for (const r of config.redirects) {
        if (r.source !== "/go") continue;
        let dest = r.destination;
        const ok = (r.has ?? []).every((h) => {
          if (h.type !== "query" || !(h.key in query)) return false;
          const m = new RegExp(`^${h.value}$`).exec(query[h.key]);
          if (!m) return false;
          for (const [k, v] of Object.entries(m.groups ?? {})) dest = dest.replace(`:${k}`, v);
          return true;
        });
        if (ok) return { dest, permanent: r.permanent };
      }
      return null;
    };
    const options = Array.from(d.querySelectorAll("form#find-your-state select[name=s] option")).map((o) => o.getAttribute("value")!).filter(Boolean);
    expect(options).toHaveLength(51);
    for (const v of options) {
      const to = resolveGo({ s: v })!;
      expect(to, v).toEqual({ dest: `/state/${v}/`, permanent: false });
      expect(existsSync(resolve(dist, `state/${v}/index.html`)), v).toBe(true);
    }
    // an empty pick, or anything that is not a code, lands back on the picker
    for (const q of [{}, { s: "" }, { s: "ohio" }, { s: "../x" }] as Record<string, string>[]) expect(resolveGo(q), JSON.stringify(q)).toEqual({ dest: "/#find-your-state", permanent: false });
    for (const source of ["/state", "/state/", "/states", "/states/"]) {
      expect(config.redirects.find((r) => r.source === source)?.destination, source).toBe("/#find-your-state");
    }
    expect(d.querySelector("#find-your-state")).not.toBeNull();
  });
});

describe("the home page", () => {
  const site = getSite();
  const daily = site.national.cadence === "daily";
  const nm = site.national.move!;

  it("prints the U.S. number from the data, its change in words in the ink of its direction, and the week in ink", () => {
    const d = doc(PAGES.home);
    expect(text(d.querySelector("h1"))).toBe("U.S. diesel average");
    const big = d.querySelector(".hero .big")!;
    expect(text(big.querySelector("span"))).toBe(formatPrice(nm.price));
    if (nm.change !== null) {
      // the signed move beside it (wide screens only)
      const move = big.querySelector(".d")!;
      expect(text(move)).toBe(formatMove(nm.change, pctOf(nm)));
      expect(move.getAttribute("class")).toMatch(/^d (up|down|muted)$/);
      // the words line: only the change wears red or blue
      const chw = d.querySelector(".hero .chw")!;
      expect(text(chw)).toMatch(/^(Up|Down) (\d+\.\d¢|\$\d\.\d{3}) from \$\d\.\d{3} (last week|yesterday)\.$|^No change from (last week|yesterday)\.$/);
      expect(text(chw.querySelector("b"))).toBe(changeWords(nm.change));
      expect(chw.getAttribute("class")).toBe("chw");
      expect(chw.querySelector("b")!.getAttribute("class")).toMatch(/^(up|down|muted)$/);
      expect(chw.querySelectorAll(".up, .down, .muted")).toHaveLength(1);
    }
    if (!daily) expect(text(d.querySelector(".hero .wkl"))).toMatch(new RegExp(String.raw`^Prices for the week of [A-Z][a-z]{2} \d{1,2}, \d{4}\. (New prices ${WEEKDAY_DATE}\.|New prices are late\.)$`));
    // the records phrase, whenever the page claims a record
    for (const note of Array.from(d.querySelectorAll(".hero .note")).map(text)) {
      if (/records/.test(note)) expect(note).toContain("in our records, which start June 2022");
    }
  });

  it("says when the next numbers land, with the date the late notice needs", () => {
    const d = doc(PAGES.home);
    const next = d.querySelector(".hero [data-next-release]")!;
    expect(next.getAttribute("data-next-release")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(next.getAttribute("data-late")).toMatch(/late/);
    expect(text(next)).toMatch(/^(New prices|EIA's next weekly numbers land) (Mon|Tue|Wed|Thu|Fri), [A-Z][a-z]{2} \d{1,2}\.$|late/);
  });

  it("says where the U.S. price was 4 weeks and a year ago, and keeps the chart one tap away", () => {
    const d = doc(PAGES.home);
    expect(text(d.querySelector(".hero .then"))).toMatch(/^4 weeks ago \$\d\.\d{3}\. A year ago \$\d\.\d{3}\.$/);
    const box = d.querySelector(".hero input#usc[type=checkbox]")!;
    expect(box).not.toBeNull();
    expect(box.hasAttribute("checked")).toBe(false);
    const label = d.querySelector("label.usc-l[for=usc]")!;
    expect(label.previousElementSibling).toBe(box);
    expect(text(label.querySelector(".o1"))).toBe("Show the U.S. price chart");
    expect(text(label.querySelector(".o2"))).toBe("Hide the U.S. price chart");
    // the chart follows the toggle, so the CSS sibling rule can fold it
    expect(d.querySelector("#usc ~ .us-chart .plot[data-v]")).not.toBeNull();
  });

  it("draws the U.S. line since our records start, one value a week, with a readout and a hint for a finger", () => {
    const d = doc(PAGES.home);
    const plot = d.querySelector(".plot[data-v]")!;
    expect(plot.getAttribute("tabindex")).toBe("0");
    expect(plot.getAttribute("aria-label")).toMatch(/arrow keys/);
    expect(plot.getAttribute("data-start")).toBe(site.weekly!.weeks[0].period);
    const values = plot.getAttribute("data-v")!.split(",");
    expect(values.length).toBeGreaterThan(200);
    expect(values[values.length - 1]).toBe(formatQuote(site.eiaUs!.price));
    expect(text(d.querySelector(".rdout .rd-v"))).toBe(formatPrice(site.eiaUs!.price));
    expect(text(d.querySelector(".rdout .rd-t"))).toBe("Slide a finger along the line to read a week.");
    expect(text(d.querySelector(".ytag"))).toBe(formatQuote(site.eiaUs!.price));
    const ys = Array.from(d.querySelectorAll(".us-chart .yl")).map(text);
    expect(ys.length).toBeGreaterThan(0);
    for (const y of ys) expect(y).toMatch(/^\$\d\.\d{2}$/);
    expect(d.querySelectorAll(".xl").length).toBeGreaterThan(2);
  });

  it("puts your state first, with every state's line ready for the script and the same plate as its page", () => {
    const d = doc(PAGES.home);
    const main = d.querySelector("main")!;
    const slot = d.querySelector("section.ys[data-ys]")!;
    // a DOM move, not CSS order: screen readers meet it first
    expect(main.firstElementChild).toBe(slot);
    expect(slot.nextElementSibling!.matches("section.hero")).toBe(true);
    // nothing is painted until the script finds a saved state
    expect(slot.hasAttribute("data-ys-state")).toBe(false);
    for (const f of ["n", "p", "c", "f", "l"]) expect(slot.querySelector(`[data-f=${f}]`), f).not.toBeNull();
    expect(slot.querySelector("a.btn.wide[data-ys-open]")!.getAttribute("href")).toBe("/#find-your-state");
    expect(text(slot.querySelector(".ans .wkl"))).toBe(text(d.querySelector(".hero .wkl")));
    const data = JSON.parse(slot.querySelector("script#ys-data[type='application/json']")!.textContent!) as { s: Record<string, [string, string]>; l: Record<string, string[]> };
    expect(Object.keys(data.s).sort()).toEqual(site.states.map((s) => s.code).sort());
    for (const s of site.states) {
      const [nameOf, key] = data.s[s.code];
      expect(nameOf).toBe(s.name);
      const line = data.l[key];
      expect(line, s.code).toHaveLength(5);
      const [price, words, from, ink, plate] = line;
      if (!s.primary) {
        // Alaska and Hawaii: no number, and no hint of one
        expect(key).toBe("");
        expect(line).toEqual(["", "No weekly price", "", "muted", "The weekly survey does not cover this state."]);
        continue;
      }
      expect(key).toBe(daily ? s.code : s.eia_series);
      expect(price).toBe(formatPrice(s.primary.price));
      if (s.primary.change !== null) {
        expect(words).toBe(changeWords(s.primary.change));
        expect(from).toMatch(/^from (\$\d\.\d{3} )?(last week|yesterday)\.$/);
      }
      expect(ink).toMatch(/^(up|down|muted)$/);
      if (!daily) {
        // the strip never contradicts the page it opens, and always says whose average it is
        const page = doc(`state/${s.slug}/index.html`);
        expect(plate, s.code).toBe(text(page.querySelector(".plate")));
        expect(plate, s.code).toMatch(/average/);
        expect(`${words} ${from}`, s.code).toBe(text(page.querySelector("main > .chw")));
      }
    }
    // the script reads the block right before it
    const page = html(PAGES.home);
    expect(page.indexOf('id="ys-data"')).toBeLessThan(page.indexOf('[data-ys]'));
  });

  it("fills your state from the saved code and saves nothing on its own", () => {
    const d = doc(PAGES.home);
    const script = d.querySelector("section.ys > script:not([type])")!.textContent!;
    // nothing saved: the block stays hidden and nothing is written
    const empty = fakeStore();
    runInline(script, d, empty.store);
    expect(d.querySelector("[data-ys]")!.hasAttribute("data-ys-state")).toBe(false);
    expect(empty.writes).toEqual([]);
    // Ohio saved: Ohio's line, in Ohio's ink, and the button opens Ohio
    const oh = site.byCode.get("OH")!;
    const saved = fakeStore({ "dailyfuel:state": "OH" });
    const d2 = doc(PAGES.home);
    runInline(script, d2, saved.store);
    const slot = d2.querySelector("[data-ys]")!;
    expect(slot.getAttribute("data-ys-state")).toBe("OH");
    expect(text(slot.querySelector(".lbl"))).toBe("Ohio diesel");
    expect(text(slot.querySelector("[data-f=p]"))).toBe(formatPrice(oh.primary!.price));
    expect(text(slot.querySelector("[data-f=c]"))).toBe(changeWords(oh.primary!.change!));
    expect(slot.querySelector("[data-f=c]")!.getAttribute("class")).toMatch(/^(up|down|muted)$/);
    expect(slot.querySelector("[data-ys-open]")!.getAttribute("href")).toBe("/state/oh/");
    expect(text(slot.querySelector("[data-ys-open]"))).toBe("Open the Ohio page");
    expect(saved.writes).toEqual([]);
  });

  it("asks for your state with a native picker that works without JS", () => {
    const d = doc(PAGES.home);
    const form = d.querySelector(".hero form.go#find-your-state")!;
    expect(form.getAttribute("action")).toBe("/go");
    expect((form.getAttribute("method") ?? "get").toLowerCase()).toBe("get");
    expect(text(form.querySelector("label[for=go-s] .g1"))).toBe("Your state");
    expect(text(form.querySelector("label[for=go-s] .g2"))).toBe("Change your state");
    const select = form.querySelector("select#go-s[name=s][required]")!;
    const opts = Array.from(select.querySelectorAll("option"));
    expect(opts).toHaveLength(52);
    expect([opts[0].getAttribute("value"), text(opts[0])]).toEqual(["", "Pick your state"]);
    const byName = [...site.states].sort((a, b) => a.name.localeCompare(b.name));
    expect(opts.slice(1).map((o) => [o.getAttribute("value"), text(o)])).toEqual(byName.map((s) => [s.slug, s.name]));
    expect(text(form.querySelector("button.btn"))).toBe("Show price");
    expect(form.querySelector("button")!.getAttribute("type") ?? "submit").toBe("submit");
    // forgetting sits at the end of the page, far from Change
    const forget = d.querySelector("main > p.fg [data-ys-forget]")!;
    expect(text(forget)).toBe("Forget my state");
    expect(text(forget.parentElement)).toBe("This device remembers your state. Forget my state");
    expect(d.querySelector("#states")!.compareDocumentPosition(forget) & 4).toBeTruthy();
  });

  it("lists the U.S. and 8 regions on the board, each with its states as code links, and who each price covers", () => {
    const d = doc(PAGES.home);
    const board = d.querySelector("section.board")!;
    expect(text(board.querySelector("h2"))).toBe("Prices by region");
    expect(Array.from(board.querySelectorAll("thead th")).map(text)).toEqual(["Region", "Price $", "Change ¢", "Change %", "Year low", "Year high", "Past year", "States"]);
    const rows = Array.from(board.querySelectorAll("tbody tr:not(.mr)"));
    expect(rows.length).toBe(9);
    expect(rows[0].getAttribute("class")).toBe("us");
    expect(text(rows[0].querySelector("th"))).toBe("U.S.");
    expect(text(rows[0].querySelector("td:last-child"))).toBe("48 states and DC");
    // the U.S. row has no member row: the headline shows it
    expect(rows[0].nextElementSibling!.getAttribute("class")).toBe("hm");
    const midwest = rows.find((r) => text(r.querySelector("th")) === "Midwest")!;
    expect(text(midwest.querySelector("td:last-child"))).toBe("15 states");
    const r20 = site.regions.find((r) => r.key === "R20")!;
    expect(text(midwest.querySelector("td"))).toBe(formatQuote(r20.move!.price));
    for (const row of rows.slice(1)) {
      expect(row.getAttribute("class")).toBe("hm");
      const region = site.regions.find((r) => r.name === text(row.querySelector("th")))!;
      expect(region, text(row.querySelector("th"))).toBeTruthy();
      const mem = row.nextElementSibling!;
      expect(mem.getAttribute("class")).toBe("mr");
      const cell = mem.querySelector("td.mem[colspan='8']")!;
      const links = Array.from(cell.querySelectorAll("a")).map((a) => [text(a), a.getAttribute("href")]);
      const codes = site.states.filter((s) => s.eia_series === region.key).map((s) => s.code).sort();
      expect(links).toEqual(codes.map((c) => [c, `/state/${c.toLowerCase()}/`]));
    }
    expect(text(board.querySelector("#board-cap"))).toMatch(/^Every state in a region shows the same weekly price, and California is priced on its own\. Prices are dollars a gallon for the week of [A-Z][a-z]{2} \d{1,2}, \d{4}\. Change is in cents from the week of [A-Z][a-z]{2} \d{1,2}\.$/);
    const notes = text(board.querySelector(".notes"));
    expect(notes).toMatch(/One price, many states\./);
    expect(notes).toMatch(/because the survey covers regions, not single states\./);
    const ns = board.querySelector(".notes p.ns")!;
    expect(text(ns)).toBe("No weekly survey. Alaska and Hawaii have no weekly price.");
    expect(Array.from(ns.querySelectorAll("a")).map((a) => a.getAttribute("href"))).toEqual(["/state/ak/", "/state/hi/"]);
  });

  it("quotes every state in name order behind one tap on phones, with the pinned code linking to its page", () => {
    const d = doc(PAGES.home);
    // where a state page's "All states" link lands
    const q = d.querySelector("section#states.q")!;
    expect(q.querySelector("#quotes")).not.toBeNull();
    expect(q.firstElementChild!.matches("input#qa[type=checkbox]")).toBe(true);
    const qa = q.querySelector("label.qa-l[for=qa]")!;
    expect(text(qa.querySelector(".q1"))).toBe("Show all 50 states and DC");
    expect(text(qa.querySelector(".q2"))).toBe("Hide the list");
    expect(q.querySelector("#find")!.getAttribute("placeholder")).toBe("Find a state");
    // with JS off the find box can't filter, so it is built switched off; quotes.ts switches it on
    expect(q.querySelector("#find")!.hasAttribute("disabled")).toBe(true);
    const rows = Array.from(d.querySelectorAll("#quotes tbody tr"));
    expect(rows).toHaveLength(51);
    expect(rows.map((r) => r.getAttribute("data-s"))).toEqual([...site.states].sort((a, b) => a.name.localeCompare(b.name)).map((s) => s.code));
    for (const r of rows) {
      const s = site.byCode.get(r.getAttribute("data-s")!)!;
      const a = r.querySelector("th[scope=row] a")!;
      expect(a.getAttribute("href")).toBe(s.href);
      expect(r.getAttribute("data-h")).toBe(s.href);
      expect(text(a)).toBe(s.code);
      const chg = r.querySelector(".c-chg");
      if (s.primary && s.primary.change !== null) {
        expect(text(chg)).toBe(signedCents(s.primary.change));
        expect(chg!.getAttribute("class")).toMatch(/^num c-chg (up|down|muted)$/);
        // the sign carries the direction, and the ink agrees with it
        const cls = chg!.getAttribute("class")!;
        if (text(chg).startsWith("+")) expect(cls).not.toContain("down");
        if (text(chg).startsWith("−")) expect(cls).not.toContain("up");
      }
    }
    const heads = Array.from(d.querySelectorAll("#quotes thead th"));
    expect(heads.slice(0, 4).map(text)).toEqual(["State", "Name", "Price $", "Change ¢"]);
    for (const th of heads.filter((h) => h.hasAttribute("data-k"))) expect(th.getAttribute("data-w"), text(th)).toBeTruthy();
    expect(d.querySelector('#quotes thead th[aria-sort="ascending"]')!.getAttribute("data-k")).toBe("n");
    expect(text(d.querySelector("#count"))).toBe("50 states and DC");
  });

  it("says why Alaska and Hawaii have no weekly price, and which taxes are old or unknown", () => {
    const d = doc(PAGES.home);
    for (const code of ["AK", "HI"]) {
      const r = d.querySelector(`#quotes tr[data-s="${code}"]`)!;
      expect(text(r)).toContain("No weekly survey");
      expect(r.querySelector("use")).toBeNull();
    }
    if (site.tax) {
      const cap = text(d.querySelector("#quotes-cap"));
      const stale = site.states.filter((s) => s.tax?.outOfDate).map((s) => s.code);
      const none = site.states.filter((s) => s.tax && s.tax.state === null).map((s) => s.code);
      for (const code of stale) {
        const cells = Array.from(d.querySelectorAll(`#quotes tr[data-s="${code}"] td`)).map(text);
        expect(cells, code).toContain("old");
        expect(cap).toContain(code);
      }
      for (const code of none) {
        const cells = Array.from(d.querySelectorAll(`#quotes tr[data-s="${code}"] td`)).map(text);
        expect(cells, code).toContain("unknown");
        expect(cap).toContain(code);
      }
      // the column says plainly it is the federal table, which a state may have changed since
      expect(cap).toContain(`Tax is each state's diesel tax in cents a gallon from the federal ${site.tax.reporting_period} table, and a state may have changed it since.`);
      if (stale.length) expect(cap).toContain("Old means the state has changed it, so that table's rate isn't shown, and the state's page says what changed (");
      if (none.length) expect(cap).toContain("Unknown means the table has no rate");
      // what each one changed is on its own page (each row's code links there), not repeated here, which keeps
      // the home page inside its budget in AAA mode too
      expect(d.querySelector("#states details")).toBeNull();
      for (const s of site.states) if (s.tax?.stale) expect(text(d.querySelector("main")), s.code).not.toContain(s.tax.stale);
      // where each note came from stays in the data file, never on the page
      expect(html(PAGES.home)).not.toMatch(/dor\.mo\.gov|tax\.utah\.gov|govdelivery/);
    }
  });

  it("draws every sparkline from the sprite, one line per series", () => {
    const d = doc(PAGES.home);
    const lines = Array.from(d.querySelectorAll("svg.sprite g[id]")).map((g) => g.getAttribute("id"));
    expect(lines.sort()).toEqual(["NUS", ...site.regions.map((r) => r.key)].map((k) => `spk-${k}`).sort());
    const sparks = Array.from(d.querySelectorAll("svg.spk"));
    expect(sparks.length).toBe(9 + site.states.filter((s) => s.eia_series).length);
    for (const s of sparks) {
      expect(s.getAttribute("role")).toBe("img");
      expect(s.getAttribute("aria-label")).toMatch(/, 52 weeks, (highest in the newest week|now \$\d\.\d{3})$/);
    }
  });

  it("carries its title, description, share sentence, canonical link and site JSON-LD", () => {
    const d = doc(PAGES.home);
    expect(text(d.querySelector("title"))).toMatch(/^DailyFuel: U\.S\. diesel \$\d\.\d{3} a gallon/);
    const meta = d.querySelector('meta[name="description"]')!.getAttribute("content")!;
    expect(meta).toMatch(/U\.S\. diesel is \$\d\.\d{3} a gallon/);
    expect(meta).toMatch(/\b(up|down) \d+\.\d¢|unchanged/);
    expect(d.querySelector('link[rel="canonical"]')!.getAttribute("href")).toBe("https://dailydiesel.vercel.app/");
    expect(d.querySelector('script[type="application/ld+json"]')).not.toBeNull();
    expect(d.querySelector('meta[property="og:image"]')!.getAttribute("content")).toMatch(/\/og\/us-\d{4}-\d{2}-\d{2}-[a-z]\.png$/);
    expect(d.querySelector("[data-share] button")!.getAttribute("data-text")).toMatch(/^U\.S\. diesel is \$\d\.\d{3} a gallon/);
  });

  it("tells a link preview what the site is, with this week's U.S. price", () => {
    const d = doc(PAGES.home);
    const og = (p: string) => d.querySelector(`meta[property="og:${p}"]`)!.getAttribute("content")!;
    expect(og("title")).toBe("DailyFuel: free diesel prices and trip fuel costs for truck drivers");
    const said = og("description");
    expect(said.startsWith(`U.S. diesel is ${formatPrice(nm.price)} a gallon`)).toBe(true);
    expect(said).toMatch(/\. Free for truck drivers: .*, a fuel surcharge calculator, trip fuel cost by state and a truck stop map\. No ads, no sign up\.$/);
    expect(said).not.toMatch(/every state|\blive\b|pump/i);
    // the U.S. card names the site too
    expect(og("image:alt")).toMatch(/\. Free diesel prices and trip costs for truck drivers\.$/);
    // the tab title and the search snippet keep the number first
    expect(text(d.querySelector("title"))).toMatch(/^DailyFuel: U\.S\. diesel \$/);
    // a state page's preview is its own title and description, as before
    const oh = doc(PAGES.ohio);
    expect(oh.querySelector('meta[property="og:title"]')!.getAttribute("content")).toBe(text(oh.querySelector("title")));
    expect(oh.querySelector('meta[property="og:description"]')!.getAttribute("content")).toBe(oh.querySelector('meta[name="description"]')!.getAttribute("content"));
  });

  it("says who it is for under the U.S. price, with the surcharge and a sample trip a click away", () => {
    const d = doc(PAGES.home);
    const pitch = d.querySelector(".hero .lead > .pitch")!;
    // under the price block, the week and the picker, so a small phone still shows the picker on its
    // first screen (320 by 568, Safari's view of an iPhone SE), with the pitch right under it
    const before = Array.from(d.querySelectorAll(".hero .lead > *"));
    expect(before.indexOf(pitch)).toBeGreaterThan(before.indexOf(d.querySelector(".hero .lead > p.wkl")!));
    expect(pitch.previousElementSibling!.matches("form#find-your-state")).toBe(true);
    expect(pitch.nextElementSibling === null || pitch.nextElementSibling.matches("p.then")).toBe(true);
    const line = pitch.querySelector("p")!;
    expect(text(line.querySelector("b"))).toBe("Free for truck drivers:");
    expect(text(line)).toBe(
      daily
        ? "Free for truck drivers: today's diesel price for your state, a fuel surcharge calculator, trip fuel cost by state and a truck stop map. No ads, no sign up."
        : "Free for truck drivers: the weekly DOE diesel price for your region, a fuel surcharge calculator, trip fuel cost by state and a truck stop map. No ads, no sign up.",
    );
    const links = Array.from(pitch.querySelectorAll("p.go-to > a.btn")).map((a) => [text(a), a.getAttribute("href")!]);
    // the money tools lead: the surcharge, then a trip's fuel cost; the map stays in the header
    expect(links).toEqual([
      ["Fuel surcharge", "/surcharge/"],
      ["Try Chicago to Denver", "/map/#Chicago%2C%20IL%7CDenver%2C%20CO"],
    ]);
    expect(d.querySelector("header nav a[href='/map/']")).not.toBeNull();
    // the map reads that address as the trip "A|B"
    expect(decodeURIComponent(links[1][1].split("#")[1]).split("|")).toEqual(["Chicago, IL", "Denver, CO"]);
    // a phone shows it until a state is saved; then the saved state leads and the line goes
    const css = Array.from(d.querySelectorAll("style")).map((s) => s.textContent).join("\n");
    expect(css).toMatch(/@media \(max-width: ?479px\)\{[^@]*?\.ys\[data-ys-state\]\+\.hero \.pitch[,{]/);
    expect(css).not.toMatch(/(^|[},])\.pitch(,[^{}]*)?\{[^}]*display:none/);
  });

  it("stays inside its budget: under 20 KB gzipped, under 3 KB of inline JS", () => {
    const page = html(PAGES.home);
    expect(gz(page)).toBeLessThan(20 * 1024);
    const scripts = inlineScripts(page);
    expect(scripts.length).toBeGreaterThan(3);
    expect(gz(scripts.join("\n"))).toBeLessThan(3 * 1024);
  });
});

describe("the production build, the one Vercel ships", () => {
  // with an existing plain build named and no production one, there is nothing to read
  const noProd = Boolean(process.env.DAILYFUEL_BUILT_DIR) && !process.env.DAILYFUEL_BUILT_PROD_DIR;

  it.skipIf(noProd)("stays inside the same budgets with the analytics script on the page", () => {
    const page = readFileSync(resolve(prod, PAGES.home), "utf8");
    expect(gz(page)).toBeLessThan(20 * 1024);
    // the analytics tag has no body; what it adds to the inline scripts is nothing
    expect(gz(inlineScripts(page).join("\n"))).toBeLessThan(3 * 1024);
    // every state page, since which one is largest moves with the week's data (Arizona, then Tennessee)
    const states = getSite().states.map((s) => `state/${s.slug}/index.html`);
    expect(states).toHaveLength(51);
    for (const file of [...states, PAGES.surcharge]) {
      const state = readFileSync(resolve(prod, file), "utf8");
      expect(gz(state), file).toBeLessThan(12 * 1024);
      expect(gz([...state.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n")), file).toBeLessThan(3 * 1024);
    }
  });

  it.skipIf(noProd)("loads Vercel's own analytics script and nothing else from anywhere, with no queue stub", () => {
    for (const file of Object.values(PAGES)) {
      const d = parseHTML(readFileSync(resolve(prod, file), "utf8")).document;
      expect(Array.from(d.querySelectorAll("script[src]")).map((s) => s.getAttribute("src")), file).toEqual(["/_vercel/insights/script.js"]);
      expect(d.querySelector("script[src]")!.hasAttribute("defer")).toBe(true);
      // the site never calls va(), so the stub Vercel's snippet starts with stays out
      for (const s of Array.from(d.querySelectorAll("script:not([src])"))) expect(s.textContent, file).not.toMatch(/window\.va\b/);
    }
  });
});

describe("the state page", () => {
  const site = getSite();

  it("prints Ohio's answer block: the price, the move in words, whose average it is and which week", () => {
    const d = doc(PAGES.ohio);
    const oh = site.byCode.get("OH")!;
    expect(text(d.querySelector("h1 .sym"))).toBe("OH");
    expect(text(d.querySelector("h1 .nmbig"))).toBe("Ohio");
    expect(text(d.querySelector(".back a"))).toBe("All states");
    // lands on the home page's ALL STATES table
    expect(d.querySelector(".back a")!.getAttribute("href")).toBe("/#states");
    // one slot for Save as my state and Your saved state, from the first paint
    const mine = d.querySelector(".head-row [data-mine]")!;
    expect(text(mine.querySelector("button.btn"))).toBe("Save as my state");
    expect(mine.querySelector("button")!.getAttribute("type")).toBe("button");
    expect(text(mine.querySelector(".saved[tabindex='-1']"))).toBe("Your saved state");
    const big = d.querySelector("main > .big")!;
    expect(text(big.firstElementChild)).toBe(formatPrice(oh.primary!.price));
    const move = big.querySelector(".d");
    if (move) expect(text(move)).toMatch(/^[+−]\d+\.\d¢ [+−]?\d+\.\d%$/);
    const chw = d.querySelector("main > .chw")!;
    expect(chw.previousElementSibling).toBe(big);
    expect(text(chw)).toMatch(/^(Up|Down) (\d+\.\d¢|\$\d\.\d{3}) from \$\d\.\d{3} last week\.$|^No change from last week\.$/);
    expect(text(chw.querySelector("b"))).toBe(changeWords(oh.primary!.change!));
    // only the change itself wears red or blue
    expect(chw.querySelectorAll(".up, .down, .muted")).toHaveLength(1);
    expect(chw.querySelector("b")!.getAttribute("class")).toMatch(/^(up|down|muted)$/);
    expect(text(d.querySelector(".plate"))).toBe("Midwest weekly average, shared by 15 states");
    const week = text(d.querySelector(".head-row.line .wkl"));
    expect(week).toMatch(/^Prices for the week of \w{3} \d{1,2}, \d{4}\. (New prices \w{3}, \w{3} \d{1,2}\.|New prices are late\.)$/);
    expect(d.querySelector(".head-row.line [data-next-release][data-late]")).not.toBeNull();
    for (const note of Array.from(d.querySelectorAll("main > .note")).map(text)) {
      if (note.startsWith("Highest")) expect(note).toMatch(/^Highest Midwest price in (our records, which start June 2022|52 weeks|the past year)\.$/);
    }
    expect(d.querySelector("header [data-share] button")!.getAttribute("data-text")).toMatch(/^Diesel in Ohio's region, the Midwest, averaged \$\d\.\d{3} a gallon this week, (down|up) \d+\.\d cents\. Weekly DOE price\.$|, no change\. Weekly DOE price\.$/);
    expect(text(d.querySelector("title"))).toBe(`Ohio diesel price: Midwest weekly average ${formatPrice(oh.primary!.price)} | DailyFuel`);
  });

  it("says in every title that it is a diesel price, and whose weekly average, and in the plate who shares it", () => {
    for (const s of site.states) {
      const d = doc(`state/${s.slug}/index.html`);
      const title = text(d.querySelector("title"));
      const plate = text(d.querySelector(".plate"));
      if (!s.primary) {
        // Alaska and Hawaii: no survey, and no price passed off as one
        expect(s.eia_series, s.code).toBeNull();
        expect(title).toBe(`${s.name} diesel price: no weekly survey | DailyFuel`);
        expect(d.querySelector(".plate"), s.code).toBeNull();
      } else if (s.eia_series === "SCA") {
        // California's is its own average, not a region's
        expect(title).toBe(`California diesel price: weekly average ${formatPrice(s.primary.price)} | DailyFuel`);
        expect(plate).toBe("California's own weekly average");
      } else {
        const region = s.eia_series === "R5XCA" ? "West Coast (outside California)" : s.regionName;
        expect(title, s.code).toBe(`${s.name} diesel price: ${region} weekly average ${formatPrice(s.primary.price)} | DailyFuel`);
        expect(plate, s.code).toMatch(/^[A-Z][a-z]+( [A-Z][a-z]+)? weekly average( outside California)?, shared by \d+ states?( and DC)?$/);
      }
      // a regional average is never called a daily or a live price
      expect(title, s.code).not.toMatch(/\b(daily|live)\b/i);
    }
  });

  it("puts no source link above the chart, and folds the AAA link, the DOE line and the dyed diesel line into the tax section", () => {
    const d = doc(PAGES.ohio);
    const aaa = d.querySelector("a[href='https://gasprices.aaa.com/?state=OH']")!;
    expect(text(aaa)).toBe("Check today's Ohio average on AAA's website");
    const fold = aaa.closest("details.more")!;
    expect(fold).not.toBeNull();
    expect(fold.closest("section[aria-labelledby=tax-title]")).not.toBeNull();
    expect(text(fold.querySelector("summary.btn.wide"))).toBe("What the price and tax include");
    expect(fold.hasAttribute("open")).toBe(false);
    const inside = text(fold);
    expect(inside).toContain(DOE_LINE);
    expect(inside).toContain("Dyed farm diesel is untaxed");
    // nothing from aaa.com before the chart
    const chart = d.querySelector("section.ch")!;
    for (const a of Array.from(d.querySelectorAll("main a[href*='aaa.com']"))) expect(chart.compareDocumentPosition(a) & 4, a.outerHTML).toBeTruthy();
  });

  it("says the tax vintage in plain words in the fold", () => {
    // taxVintage names the federal table and dates it by its newest rate (no agency initials)
    const d = doc(PAGES.ohio);
    const fold = text(d.querySelector("section[aria-labelledby=tax-title] details.more"));
    expect(fold).toMatch(new RegExp(String.raw`The newest rate in the federal ${site.tax!.reporting_period} table took effect in [A-Z][a-z]+ \d{4}`));
    expect(fold).not.toMatch(/FHWA/);
  });

  it("lists the bordering states next door, lowest first, with this state and the U.S. average in place and no colour", () => {
    for (const code of ["OH", "TN", "KY", "DC", "MN", "CA"]) {
      const s = site.byCode.get(code)!;
      const d = doc(`state/${s.slug}/index.html`);
      const nd = d.querySelector("section.nd[aria-labelledby=nd-title]")!;
      expect(nd, code).not.toBeNull();
      expect(text(nd.querySelector("h2#nd-title"))).toBe("Next door");
      const short = code === "DC" ? "DC" : s.name;
      expect(text(nd.querySelector(".sh .meta"))).toBe(`Compared with ${short}, lowest first`);
      const near = (NEIGHBORS[code] ?? []).map((c) => site.byCode.get(c)!).filter((n) => n.primary);
      const order = [...near, s].sort((a, b) => toMills(a.primary!.price) - toMills(b.primary!.price) || (a === s ? -1 : b === s ? 1 : a.name.localeCompare(b.name)));
      const items = Array.from(nd.querySelectorAll("ul.nd-l > li"));
      expect(items).toHaveLength(order.length + 1);
      order.forEach((n, i) => {
        const li = items[i];
        const cells = [text(li.querySelector(".n")), text(li.querySelector("b")), text(li.querySelector(".v"))];
        if (n === s) {
          expect(li.getAttribute("class"), code).toBe("me");
          expect(li.querySelector("a")).toBeNull();
          expect(cells).toEqual([short, formatPrice(s.primary!.price), "This state"]);
        } else {
          expect(li.querySelector("a")!.getAttribute("href"), code).toBe(n.href);
          expect(cells).toEqual([n.code === "DC" ? "DC" : n.name, formatPrice(n.primary!.price), diffWords(n.primary!.price, s.primary!.price)]);
        }
      });
      const us = items[items.length - 1];
      expect(us.getAttribute("class")).toBe("us");
      expect(us.querySelector("a")!.getAttribute("href")).toBe("/");
      expect([text(us.querySelector(".n")), text(us.querySelector("b")), text(us.querySelector(".v"))]).toEqual(["U.S. average", formatPrice(site.eiaUs!.price), diffWords(site.eiaUs!.price, s.primary!.price)]);
      // places compared are not changes over time
      expect(nd.querySelector(".up, .down")).toBeNull();
      // and they are regional averages, never pump prices
      expect(text(nd.querySelector("p.cap"))).toMatch(/^Each price is the weekly average for that state's region, not a pump price\./);
      const mates = regionMates(s, site).map((m) => m.code).sort();
      const codes = nd.querySelector("p.cap.codes");
      if (mates.length) {
        expect(text(codes)).toMatch(new RegExp(`^Same price as ${short} in \\d+ (other )?states: `));
        expect(Array.from(codes!.querySelectorAll("a")).map((a) => [text(a), a.getAttribute("href")])).toEqual(mates.map((c) => [c, `/state/${c.toLowerCase()}/`]));
      } else {
        expect(codes, code).toBeNull();
      }
      // DC has nothing on the map, so it gets a line, not a button to an empty map
      const stops = nd.querySelector("a.btn.wide[href^='/map/']");
      if (code === "DC") {
        expect(stops).toBeNull();
        expect(Array.from(nd.querySelectorAll("p.note")).map(text)).toContain("The map has no truck stops or weigh stations in DC yet.");
      } else {
        expect(stops!.getAttribute("href")).toBe(`/map/#${s.slug}`);
        expect(text(stops)).toBe(`Truck stops in ${short}`);
      }
    }
    const oh = doc(PAGES.ohio);
    expect(text(oh.querySelector(".nd-l li .n"))).toBe("West Virginia");
    expect(text(oh.querySelector(".nd .cap"))).toBe("Each price is the weekly average for that state's region, not a pump price. Pennsylvania is in the Central Atlantic region and West Virginia is in the Lower Atlantic region.");
    // California is the one state EIA prices on its own: never "the California region", on its page or its neighbours'
    const az = doc("state/az/index.html");
    expect(text(az.querySelector(".nd .cap"))).toBe("Each price is the weekly average for that state's region, not a pump price. California has its own average. New Mexico is in the Gulf Coast region and Utah is in the Rocky Mountain region.");
    expect(text(doc("state/ca/index.html").querySelector(".nd .cap"))).toBe("Each price is the weekly average for that state's region, not a pump price. California has its own average. Arizona, Nevada and Oregon are in the West Coast outside California region.");
    for (const c of ["ca", "nv", "or"]) {
      const cap = text(doc(`state/${c}/index.html`).querySelector(".nd .cap"));
      expect(cap, c).toContain("California has its own average.");
      expect(cap, c).not.toContain("the California region");
    }
    expect(text(doc("state/wa/index.html").querySelector(".nd .cap"))).not.toContain("California");
    // the old 14 row same price tax table is gone
    expect(oh.querySelector("section.peers")).toBeNull();
  });

  it("draws the two charts behind a CSS only range switch, with the numbers under them", () => {
    const d = doc(PAGES.ohio);
    const section = d.querySelector("section.ch")!;
    expect(text(section.querySelector("h2"))).toBe("Midwest price history");
    const kids = Array.from(section.children);
    expect(kids[0].matches("input[type=radio]#r1[checked]")).toBe(true);
    expect(kids[1].matches("input[type=radio]#r2")).toBe(true);
    expect(kids[2].matches(".sh")).toBe(true);
    expect(kids[0].getAttribute("aria-label")).toBe("Price chart, past year");
    expect(kids[1].getAttribute("aria-label")).toMatch(/^Price chart, since /);
    expect(Array.from(section.querySelectorAll(".rng label")).map(text)).toEqual(["Past year", "Since June 2022"]);
    const plots = Array.from(section.querySelectorAll(".plot[data-from][data-to]"));
    expect(plots).toHaveLength(2);
    for (const p of plots) {
      expect(p.getAttribute("tabindex")).toBe("0");
      expect(p.getAttribute("aria-label")).toMatch(/^Midwest weekly diesel price\b.* Now \$\d\.\d{3}.* High \$\d\.\d{3}.* Low \$\d\.\d{3}.* Every week is in the table below\.$/);
      expect(p.querySelectorAll("path.grid, path.ln, path.pt")).toHaveLength(3);
      for (const y of Array.from(p.querySelectorAll(".yl")).map(text)) expect(y).toMatch(/^\$\d\.\d{2}$/);
      expect(text(p.querySelector(".ytag"))).toBe(text(d.querySelector("main > .big")!.firstElementChild).slice(1));
    }
    for (const x of Array.from(plots[0].querySelectorAll(".xl")).map(text)) expect(x).toMatch(/^(Jan|Apr|Jul|Oct)$/);
    for (const x of Array.from(plots[1].querySelectorAll(".xl")).map(text)) expect(x).toMatch(/^20\d\d$/);
    const readouts = Array.from(section.querySelectorAll(".rdout"));
    expect(readouts).toHaveLength(2);
    expect(text(readouts[0].querySelector(".rd-v"))).toMatch(/^\$\d\.\d{3}$/);
    for (const r of readouts) expect(text(r.querySelector(".rd-t"))).toBe("Slide a finger along the line to read a week.");
    // the table twin, which the readout script reads its numbers from
    const table = d.querySelector(".numbers table")!;
    expect(text(d.querySelector(".numbers summary"))).toBe("Show the numbers");
    expect(Array.from(table.querySelectorAll("thead th")).map(text)).toEqual(["Week of", "Price $"]);
    const rows = Array.from(table.querySelectorAll("tbody tr"));
    expect(rows.length).toBeGreaterThan(200);
    expect(text(rows[0].querySelector("td"))).toMatch(/^\w{3} \d{1,2}, \d{4}$/);
    // every cell after the date is a price, with no class of its own; its head says which series
    expect(text(rows[0].querySelector("td + td"))).toBe(text(plots[0].querySelector(".ytag")));
    expect(table.querySelector("tbody td[class]:not(.muted)")).toBeNull();
    expect(Array.from(table.querySelectorAll("thead th.v")).map(text)).toEqual(["Price $"]);
  });

  it("boxes then and now in words, and the tax with the key fact first", () => {
    const d = doc(PAGES.ohio);
    const stats = d.querySelectorAll("dl.stats");
    expect(stats).toHaveLength(2);
    expect(text(d.querySelector("h2#stats-title"))).toBe("Then and now");
    expect(text(d.querySelector("h2#stats-title + .meta"))).toBe("Midwest average, dollars a gallon");
    expect(Array.from(stats[0].querySelectorAll("dt")).map(text)).toEqual(["4 weeks ago", "A year ago", "Past year high", "Past year low"]);
    const values = Array.from(stats[0].querySelectorAll("dd:not(.s)")).map(text);
    for (const v of values) expect(v).toMatch(/^\$\d\.\d{3}$/);
    const subs = Array.from(stats[0].querySelectorAll("dd.s")).map(text);
    expect(subs[0]).toMatch(/^((Up|Down) (\d+\.\d¢|\$\d\.\d{3})|No change) since then$/);
    expect(subs[1]).toMatch(/^((Up|Down) (\d+\.\d¢|\$\d\.\d{3})|No change) since then$/);
    expect(subs[2]).toMatch(/^Week of [A-Z][a-z]{2} \d{1,2}$/);
    expect(subs[3]).toMatch(/^Week of [A-Z][a-z]{2} \d{1,2}$/);
    // the coloured words sit inside the grey line, and only on the two changes
    expect(stats[0].querySelectorAll(".up, .down, .muted").length).toBeLessThanOrEqual(2);
    for (const el of Array.from(stats[0].querySelectorAll(".up, .down"))) expect(el.parentElement!.matches("dd.s")).toBe(true);
    // the tax half on a state whose federal rate is still current (Ohio's is suspended for now)
    const tn = doc(PAGES.tennessee);
    const tnStats = tn.querySelectorAll("dl.stats");
    expect(text(tn.querySelector("h2#tax-title"))).toBe("Tax");
    expect(text(tn.querySelector("h2#tax-title + .meta"))).toBe(`Cents a gallon, federal ${site.tax!.reporting_period} table`);
    const tin = tn.querySelector("section[aria-labelledby=tax-title] p.tin")!;
    // the price above is a weekly average, never one pump's; and the table may be behind the state
    expect(text(tin)).toBe(`Tax is already in the price above. From the federal ${site.tax!.reporting_period} table. Tennessee may have changed its rate since.`);
    expect(tin.nextElementSibling).toBe(tnStats[1]);
    expect(Array.from(tnStats[1].querySelectorAll("dt")).map(text)).toEqual(["Tennessee tax", "Federal tax", "Total tax", "Rank"]);
    for (const dd of Array.from(tnStats[1].querySelectorAll("dd:not(.s)")).slice(0, 3)) expect(text(dd)).toMatch(/^\d+\.\d+¢$/);
    expect(text(tnStats[1].querySelectorAll("dd:not(.s)")[3])).toMatch(/^(\d+(st|nd|rd|th) (highest|lowest)|Highest|Lowest)$/);
    expect(Array.from(tnStats[1].querySelectorAll("dd.s")).map(text)).toEqual([
      expect.stringMatching(/^Rate set [A-Z][a-z]+ \d{4}$/),
      "Same in every state",
      "State plus federal",
      expect.stringMatching(/^Out of \d+ states ranked$/),
    ]);
    // no agency table codes outside the fold
    const outside = text(tn.querySelector("section[aria-labelledby=tax-title]")).replace(text(tn.querySelector("section[aria-labelledby=tax-title] details.more")), "");
    expect(outside).not.toMatch(/MF-121T|FHWA/);
  });

  it("shows what an out of date state changed in full view, never where it was checked", () => {
    const year = site.tax!.reporting_period;
    // Ohio's tax holiday ends January 2, 2027, and the build after that drops its note (see currentTax)
    const holiday = Boolean(site.tax!.out_of_date.OH);
    const pages = [["state/mo/index.html", "MO"], [PAGES.minnesota, "MN"], ["state/ga/index.html", "GA"], ...(holiday ? [[PAGES.ohio, "OH"]] : [])] as const;
    for (const [file, code] of pages) {
      const s = site.byCode.get(code)!;
      expect(s.tax!.outOfDate, code).toBe(true);
      const d = doc(file);
      const tin = d.querySelector("section[aria-labelledby=tax-title] p.tin")!;
      expect(text(tin), code).toBe(`Tax is already in the price above. ${s.tax!.stale} So the federal ${year} rate isn't shown or ranked here.`);
      // outside the fold, so nobody has to open anything to see the rate is old
      expect(tin.closest("details"), code).toBeNull();
      const boxes = d.querySelectorAll("dl.stats")[1];
      expect(Array.from(boxes.querySelectorAll("dd.w")).map(text), code).toEqual(["Out of date", "Unknown", "Not ranked"]);
      // the sources stay in the data file
      for (const url of site.tax!.out_of_date[code].sources) expect(html(file), code).not.toContain(url);
    }
    expect(text(doc("state/mo/index.html").querySelector("p.tin"))).toContain("Missouri raised its diesel tax to 29.5 cents on July 1, 2025.");
    const oh = text(doc(PAGES.ohio).querySelector("p.tin"));
    if (holiday) expect(oh).toContain("Ohio's diesel tax is suspended from October 4, 2026 through January 2, 2027.");
    else expect(oh).toBe(`Tax is already in the price above. From the federal ${year} table. Ohio may have changed its rate since.`);
    // Georgia's suspension ends December 30, 2026, and only it goes: the standing note stays, unranked (see currentTax)
    const ga = site.tax!.out_of_date.GA;
    const off = ga.holiday ? "Georgia's diesel tax is suspended through December 30, 2026. " : "";
    expect(text(doc("state/ga/index.html").querySelector("p.tin"))).toBe(
      `Tax is already in the price above. ${off}${ga.note} So the federal ${year} rate isn't shown or ranked here.`);
    expect(site.byCode.get("GA")!.tax!.rank).toBeNull();
  });

  it("says DC is not listed and Minnesota is out of date, with no total and no rank", () => {
    const dc = doc(PAGES.dc);
    const dcTax = dc.querySelectorAll("dl.stats")[1];
    expect(text(dcTax.querySelector("dt"))).toBe("DC tax");
    expect(Array.from(dcTax.querySelectorAll("dd.w")).map(text)).toEqual(["Not listed", "Unknown", "Not ranked"]);
    expect(text(dcTax.querySelector("dd.s"))).toBe("Not in our source");
    const mn = doc(PAGES.minnesota);
    const mnTax = mn.querySelectorAll("dl.stats")[1];
    expect(text(mnTax.querySelector("dt"))).toBe("Minnesota tax");
    expect(Array.from(mnTax.querySelectorAll("dd.w")).map(text)).toEqual(["Out of date", "Unknown", "Not ranked"]);
    expect(text(mnTax.querySelector("dd.s"))).toBe("Our source is out of date");
    expect(text(mn.querySelector("section[aria-labelledby=tax-title]"))).toContain("isn't shown or ranked");
  });

  it("gives California its own plate and no same price list", () => {
    const d = doc(PAGES.california);
    expect(text(d.querySelector(".plate"))).toBe("California's own weekly average");
    expect(d.querySelector("section.peers, .nd .codes")).toBeNull();
    expect(d.querySelector("header [data-share] button")!.getAttribute("data-text")).toMatch(/^California diesel averaged \$\d\.\d{3} a gallon this week/);
  });

  it("gives Alaska an honest headline, a rough guide that says it is one, and somewhere to go", () => {
    const d = doc(PAGES.alaska);
    const big = d.querySelector("main > .big")!;
    expect(text(big)).toBe("No weekly price");
    expect(big.getAttribute("class")).toBe("big np");
    expect(d.querySelector(".plate, main > .chw")).toBeNull();
    // no number that reads as Alaska's
    expect(text(big)).not.toMatch(/\$/);
    const notes = Array.from(d.querySelectorAll("main > .note"));
    expect(text(notes[0])).toMatch(/^The government's weekly survey does not cover Alaska, so we have no Alaska price\. (For a rough guide only, the whole West Coast, California included, averaged \$\d\.\d{3} this week(, (up|down) \d+\.\d¢ from last week|, no change from last week)?\.|The nearest region it does cover is the West Coast\.)$/);
    const us = d.querySelector("main > .note a[href='/']")!;
    expect(text(us)).toBe(`U.S. average ${formatPrice(site.eiaUs!.price)} this week`);
    // the map has Alaska's weigh stations but no truck stop there, and nothing at all in Hawaii
    const stops = d.querySelector("main > .note a.btn.wide")!;
    expect(stops.getAttribute("href")).toBe("/map/#ak");
    expect(text(stops)).toBe("Weigh stations in Alaska");
    const hi = doc("state/hi/index.html");
    expect(hi.querySelector("main a.btn.wide[href^='/map/']")).toBeNull();
    expect(Array.from(hi.querySelectorAll("main > .note")).map(text)).toContain("The map has no truck stops or weigh stations in Hawaii yet.");
    // no release line for a state with no weekly number
    expect(d.querySelector("main [data-next-release]")).toBeNull();
    expect(d.querySelector(".plot, .numbers, section.peers, section.nd")).toBeNull();
    const tax = d.querySelector("dl.stats")!;
    expect(text(tax.querySelector("dt"))).toBe("Alaska tax");
    expect(d.querySelectorAll("dl.stats")).toHaveLength(1);
    // the save slot stays, so an Alaska driver can save Alaska
    expect(d.querySelector("[data-mine] button")).not.toBeNull();
    expect(d.querySelector("header [data-share] button")!.getAttribute("data-text")).toMatch(/^The government's weekly survey does not cover Alaska, so there is no Alaska price\./);
  });

  it("saves a state only when Save as my state is tapped, and keeps the scripts small", () => {
    for (const file of [PAGES.ohio, PAGES.alaska]) {
      const page = html(file);
      expect(page).toContain('"dailyfuel:state"');
      expect(page).toContain("data-mine");
      const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n");
      expect(gz(scripts)).toBeLessThan(3 * 1024);
    }
    const { document: d, Event } = parseHTML(html(PAGES.ohio)) as unknown as { document: Document; Event: typeof globalThis.Event };
    const slot = d.querySelector("[data-mine]")!;
    // the script sits right after the head row, so the slot is right before the price paints
    const script = slot.closest(".head-row")!.nextElementSibling!;
    expect(script.tagName).toBe("SCRIPT");
    // another state saved: opening Ohio leaves it alone and offers the button
    const other = fakeStore({ "dailyfuel:state": "WV" });
    runInline(script.textContent!, d, other.store);
    expect(other.writes).toEqual([]);
    expect(slot.getAttribute("data-mine")).toBe("n");
    // a first ever visit saves nothing either
    const fresh = fakeStore();
    const d2 = doc(PAGES.ohio);
    runInline(script.textContent!, d2, fresh.store);
    expect(fresh.writes).toEqual([]);
    // back on the page that had West Virginia saved: a tap saves Ohio, and the slot says so
    slot.querySelector("button")!.dispatchEvent(new Event("click"));
    expect(other.writes).toEqual(["dailyfuel:state=OH"]);
    expect(slot.getAttribute("data-mine")).toBe("y");
  });

  it("stays under 12 KB gzip, Tennessee with its 8 neighbours included", () => {
    // every state page: which one is largest moves with the week's data
    for (const file of site.states.map((s) => `state/${s.slug}/index.html`)) {
      expect(gz(html(file)), file).toBeLessThan(12 * 1024);
      expect(gz([...html(file).matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join("\n")), file).toBeLessThan(3 * 1024);
    }
  });

  it("keeps the phone's order in the markup and only sets it in two columns on a wide screen", () => {
    // what each child of main is, in order (the inline scripts paint nothing)
    const parts = (file: string) =>
      Array.from(doc(file).querySelectorAll("main > *"))
        .filter((el) => el.tagName !== "SCRIPT")
        .map((el) =>
          el.matches(".head-row:not(.line)") ? "head" : el.matches("section.nd") ? "next door" : el.matches("section.ch") ? "chart"
            : el.matches("details.numbers") ? "numbers" : el.matches("section.tn[aria-labelledby=stats-title]") ? "then and now"
              : el.matches("section.tx[aria-labelledby=tax-title]") ? "tax" : el.tagName === "P" ? "p" : el.tagName,
        );
    // The wide layout is for screens only, so paper and phones keep one column, and only for a page with a
    // box for the right column: next door, or the tax boxes on a page with no weekly price (Alaska, Hawaii).
    const css = [...html(PAGES.ohio).matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("");
    const at = css.indexOf("@media screen and (min-width:1024px){");
    expect(at).toBeGreaterThan(-1);
    const wide = css.slice(at, css.indexOf("}}", at) + 2);
    const gate = wide.match(/^@media screen and \(min-width:1024px\)\{(main:has\([^{]*\))\{([^}]*)\}/)!;
    expect(gate, "the grid only where there is a right column box").not.toBeNull();
    expect(gate[1]).toBe("main:has(>.nd,>.np)");
    expect(gate[2]).toMatch(/display:grid/);
    // the paragraphs and then and now flow down the left, however many lines the answer has, and the right
    // box spans them to the grid's last explicit row, which takes up whichever side is taller
    expect(gate[2]).toMatch(/grid-template:repeat\((\d+),auto\) 1fr\//);
    expect(gate[2]).toContain("grid-auto-flow:dense");
    expect(wide).toContain("main>p,.tn{grid-column:1}");
    expect(wide).toContain(".nd,.np~.tx{grid-area:3/2/-1}");
    expect(wide).not.toMatch(/\.tn\{grid-(area|row)/);
    // The right box starts in the row under the head row and is never pulled up over it, so the whole of
    // Save as my state takes a click (a negative margin there once left its lower half dead)
    expect(wide).not.toMatch(/margin[\w-]*:-/);
    const rows = Number(gate[2].match(/repeat\((\d+),auto\)/)![1]);
    const grid = (file: string) => doc(file).querySelector(gate[1]) !== null;
    if (site.mode === "aaa+eia") {
      // AAA's daily prices: no next door on any page, so every page with a price keeps the one column
      for (const s of site.states) {
        const d = doc(`state/${s.slug}/index.html`);
        expect(d.querySelector("main > .nd"), s.code).toBeNull();
        if (s.primary) expect(grid(`state/${s.slug}/index.html`), s.code).toBe(false);
      }
      return;
    }
    // the answer is paragraphs, all of them before next door, and fewer than the rows the left column has
    for (const file of [PAGES.ohio, PAGES.tennessee, PAGES.dc, PAGES.california, PAGES.minnesota]) {
      const got = parts(file);
      const answer = got.slice(2, got.indexOf("next door"));
      expect(got.slice(0, 2), file).toEqual(["p", "head"]);
      expect(answer.length, file).toBeGreaterThanOrEqual(3);
      expect(answer.length + 3, file).toBeLessThanOrEqual(rows);
      expect(new Set(answer), file).toEqual(new Set(["p"]));
      expect(got.slice(2 + answer.length), file).toEqual(["next door", "chart", "numbers", "then and now", "tax"]);
      expect(grid(file), file).toBe(true);
    }
    // Alaska: the answer, then the tax boxes, which take next door's place
    expect(parts(PAGES.alaska)).toEqual(["p", "head", "p", "p", "p", "p", "tax"]);
    expect(doc(PAGES.alaska).querySelector("main > .np ~ .tx")).not.toBeNull();
    expect(grid(PAGES.alaska)).toBe(true);
  });
});

describe("the 404 page", () => {
  it("says the page doesn't exist in plain words and shows the Find your state list, open, saving a pick for the home page", () => {
    const d = doc(PAGES.missing);
    const back = d.querySelector(".back a")!;
    expect(text(back)).toBe("All states");
    expect(back.getAttribute("href")).toBe("/#states");
    expect(Array.from(d.querySelectorAll("main p")).map(text)).toContain("This page doesn't exist. Pick your state below.");
    // the prices are regional averages, never a price for every state
    expect(text(d.querySelector("main a[href='/']"))).toBe("See this week's diesel prices");
    expect(text(d.querySelector("main"))).not.toMatch(/every state/i);
    const find = d.querySelector("details[data-ys-find]")!;
    expect(find.hasAttribute("open")).toBe(true);
    expect(find.querySelectorAll("a[data-ys-pick]")).toHaveLength(51);
    // the strip's lines are the home page's; here the list is just links
    expect(find.querySelector("[data-px]")).toBeNull();
    expect(html(PAGES.missing)).toContain("[data-ys-list]");
  });
});

describe("the about page", () => {
  it("goes back to all states without a mark, and says the tax is already in the price", () => {
    const d = doc(PAGES.about);
    const back = d.querySelector(".back a")!;
    expect(text(back)).toBe("All states");
    expect(back.getAttribute("href")).toBe("/#states");
    expect(text(d.querySelector("main"))).toMatch(/Both are already in the pump price\./);
  });

  it("names the out of date states in one sentence whose every part agrees in number", () => {
    const stale = getSite().states.filter((s) => s.tax?.outOfDate);
    const p = Array.from(doc(PAGES.about).querySelectorAll("main p")).map(text).find((t) => t.includes("known to be out of date"))!;
    if (stale.length === 1) {
      expect(p).toMatch(/^FHWA's rate for .+ is known to be out of date, because the state has changed it since, so that page says what changed and it isn't ranked\./);
    } else {
      expect(stale.length).toBeGreaterThan(1);
      expect(p).toMatch(/^FHWA's rates for .+ are known to be out of date, because those states have changed them since, so those pages say what changed and they aren't ranked\./);
    }
  });

  it("keeps each licence in brackets on one line with its bracket, though the link is a block on a phone", () => {
    const d = doc(PAGES.about);
    const credits = Array.from(d.querySelectorAll(".prose p")).find((p) => text(p).startsWith("The map: truck stops"))!;
    expect(text(credits)).toContain("Iowa DOT (CC BY 4.0), and weigh station and truck service points from DailyFuel (CC BY 4.0). Freight roads");
    expect(text(credits)).toContain("Place names are from GeoNames (CC BY 4.0).");
    // a link right after "(" sits in a no wrap span with both brackets, so the line can't break between them
    const opened = Array.from(credits.querySelectorAll("a")).filter((a) => (a.previousSibling?.textContent ?? "").endsWith("("));
    expect(opened.length).toBe(3);
    for (const a of opened) {
      expect(a.parentElement!.matches("span.nw"), text(a)).toBe(true);
      expect(text(a.parentElement)).toBe("(CC BY 4.0)");
    }
    const css = Array.from(d.querySelectorAll("style")).map((s) => s.textContent).join("\n");
    expect(css).toContain(".prose .nw{white-space:nowrap}");
  });
});

describe("the surcharge page", () => {
  const site = getSite();
  const weeks = site.weekly!.weeks.slice(-SURCHARGE_WEEKS).reverse();
  const latest = weeks[0];
  const names: Record<string, string> = { NUS: "U.S.", R10: "East Coast", R50: "West Coast", ...REGION_NAMES };
  /** The page's own script, the one that works out the surcharge. */
  const script = (d: Document) =>
    Array.from(d.querySelectorAll("script:not([type])")).find((s) => (s.textContent ?? "").includes('"dailyfuel:surcharge"'))!.textContent!;
  /** The page with its script run against a fake phone, and ways to change a field the way a driver does. */
  function live(store: unknown = fakeStore().store, edit?: (d: Document) => void) {
    const { document: d, Event } = parseHTML(html(PAGES.surcharge)) as unknown as { document: Document; Event: typeof globalThis.Event };
    edit?.(d);
    new Function("document", "window", script(d))(d, { localStorage: store });
    const field = (id: string) => d.getElementById(id) as HTMLInputElement;
    const fire = (el: Element, type: string) => el.dispatchEvent(new Event(type, { bubbles: true }));
    return {
      d,
      field,
      out: () => text(d.getElementById("sc-out")),
      used: () => text(d.getElementById("sc-used")),
      error: (id: string) => text(d.getElementById(`${id}-e`)),
      /** a pick from a list: the selected mark moves, which is what select.value reads here */
      pick(id: string, value: string) {
        for (const o of Array.from(field(id).querySelectorAll("option"))) {
          if (o.getAttribute("value") === value) o.setAttribute("selected", "");
          else o.removeAttribute("selected");
        }
        fire(field(id), "input");
        fire(field(id), "change");
      },
      /** typing, and leaving the field when `leave` is set */
      type(id: string, value: string, leave = false) {
        field(id).value = value;
        fire(field(id), "input");
        if (leave) fire(field(id), "change");
      },
    };
  }
  const want = (key: string, period: string, price: number | null, base: string, mpg: string) =>
    surcharge({ name: names[key], period, price, base: readBase(base), mpg: readMpg(mpg) });
  const first = () => want("NUS", latest.period, latest.values.NUS, "1.25", "6");

  it("names itself, and is in the sitemap", () => {
    const d = doc(PAGES.surcharge);
    expect(text(d.querySelector("title"))).toBe("Fuel surcharge calculator from the DOE diesel price | DailyFuel");
    expect(d.querySelector('link[rel="canonical"]')!.getAttribute("href")).toBe("https://dailydiesel.vercel.app/surcharge/");
    const meta = d.querySelector('meta[name="description"]')!.getAttribute("content")!;
    expect(meta).toMatch(
      /^Work out a fuel surcharge from the weekly DOE diesel price, the U\.S\. or a region\. The U\.S\. price for the week of [A-Z][a-z]{2} \d{1,2}, \d{4} is \$\d\.\d{3} a gallon, so a \$1\.25 base at 6 MPG (comes to \d+\.\d¢ a mile|pays no surcharge)\.$/,
    );
    expect(text(d.querySelector("h1"))).toBe("Fuel surcharge");
    expect(readFileSync(resolve(dist, "sitemap-0.xml"), "utf8")).toContain("<loc>https://dailydiesel.vercel.app/surcharge/</loc>");
  });

  it("works out the U.S. price for the newest week, a $1.25 base and 6 MPG before any script runs", () => {
    const d = doc(PAGES.surcharge);
    expect(first().answer).toMatch(/^\d+\.\d¢ a mile, \$[\d,]+ on 1,000 miles\.$/);
    const out = d.getElementById("sc-out")!;
    expect(text(out)).toBe(first().answer);
    // the answer changes as a number is typed; a screen reader hears it from sc-say once it settles
    expect(out.hasAttribute("role")).toBe(false);
    expect(out.hasAttribute("aria-live")).toBe(false);
    expect(d.getElementById("sc-say")!.getAttribute("role")).toBe("status");
    expect(text(d.getElementById("sc-say"))).toBe("");
    expect(text(d.getElementById("sc-used"))).toBe(first().used);
    expect(first().used).toBe(`U.S. DOE price ${formatPrice(latest.values.NUS!)}, week of ${formatDate(latest.period)}. Base $1.250, 6 MPG.`);
    // the fields wait for the script, showing what the answer used
    expect(d.querySelector("#sc fieldset")!.hasAttribute("disabled")).toBe(true);
    expect(d.getElementById("sc-b")!.getAttribute("value")).toBe("1.25");
    expect(d.getElementById("sc-m")!.getAttribute("value")).toBe("6");
    expect(text(d.querySelector("main .wkl"))).toMatch(
      new RegExp(String.raw`^Prices for the week of ${formatDate(latest.period)}\. (New prices ${WEEKDAY_DATE}\.|New prices are late\.)$`),
    );
  });

  it("offers the U.S. and every region by the site's names, and a year of weeks, newest first", () => {
    const d = doc(PAGES.surcharge);
    const agg = site.raw.states.aggregates;
    expect([agg.NUS.label, agg.R10.label, agg.R50.label]).toEqual(["U.S.", "East Coast", "West Coast"]);
    const series = Array.from(d.querySelectorAll("#sc-s option")).map((o) => [o.getAttribute("value"), text(o), o.hasAttribute("selected")]);
    expect(series).toEqual(SURCHARGE_SERIES.map((k) => [k, names[k], k === "NUS"]));
    // the one name too long for a closed list on a 320px phone shows short there
    expect(Array.from(d.querySelectorAll("#sc-s option[label]")).map((o) => [o.getAttribute("value"), o.getAttribute("label")])).toEqual([["R5XCA", "West Coast outside CA"]]);
    const options = Array.from(d.querySelectorAll("#sc-w option"));
    expect(options).toHaveLength(Math.min(SURCHARGE_WEEKS, site.weekly!.weeks.length));
    expect(options.map((o) => o.getAttribute("value"))).toEqual(weeks.map((w) => w.period));
    expect(options.map(text)).toEqual(weeks.map((w) => formatDate(w.period)));
    expect(options.filter((o) => o.hasAttribute("selected")).map((o) => o.getAttribute("value"))).toEqual([latest.period]);
  });

  it("gives every field a label you can see, and ties each typed number to its error", () => {
    const d = doc(PAGES.surcharge);
    const labels = ["sc-s", "sc-w", "sc-b", "sc-m"].map((id) => text(d.querySelector(`label[for="${id}"]`)));
    expect(labels).toEqual(["DOE price", "Week of", "Base price, $ a gallon", "Contract MPG, miles per gallon"]);
    for (const [id, err] of [["sc-b", BASE_ERROR], ["sc-m", MPG_ERROR]]) {
      const input = d.getElementById(id)!;
      expect(input.getAttribute("inputmode")).toBe("decimal");
      expect(input.getAttribute("data-err")).toBe(err);
      expect(input.hasAttribute("aria-invalid")).toBe(false);
      const box = d.getElementById(input.getAttribute("aria-describedby")!)!;
      expect(box.tagName).toBe("P");
      expect(text(box)).toBe("");
      expect(box.getAttribute("aria-live")).toBe("polite");
    }
  });

  it("prints the DOE prices for the last four weeks, a row a price, the newest in bold and only the change in colour", () => {
    const d = doc(PAGES.surcharge);
    const cols = weeks.slice(0, 4);
    const heads = Array.from(d.querySelectorAll(".sc-t thead th"));
    expect(heads.map(text)).toEqual(["Price", ...cols.map((w) => formatShortDate(w.period)), "Change ¢"]);
    expect(heads.slice(1, 5).map((h) => h.getAttribute("aria-label"))).toEqual(cols.map((w) => `Week of ${formatDate(w.period)}`));
    expect(heads[1].classList.contains("lt")).toBe(true);
    // a phone shows the newest two weeks and the change, so the table never scrolls sideways
    expect(heads.map((h) => h.classList.contains("old"))).toEqual([false, false, false, true, true, false]);
    const rows = Array.from(d.querySelectorAll(".sc-t tbody tr"));
    expect(rows.map((r) => text(r.querySelector("th")))).toEqual(SURCHARGE_SERIES.map((k) => names[k]));
    SURCHARGE_SERIES.forEach((k, i) => {
      const cells = Array.from(rows[i].querySelectorAll("td"));
      expect(cells.slice(0, 4).map(text), k).toEqual(cols.map((w) => (w.values[k] === null ? "n/a" : formatQuote(w.values[k]!))));
      expect(cells[0].classList.contains("lt")).toBe(true);
      for (const c of cells.slice(0, 4)) expect(c.matches(".up, .down"), k).toBe(false);
      const [now, was] = [cols[0].values[k], cols[1].values[k]];
      if (now === null || was === null) expect(text(cells[4])).toBe("n/a");
      else {
        expect(text(cells[4]), k).toBe(signedCents(now - was));
        expect(cells[4].getAttribute("class"), k).toBe(`num ${moveClass(now - was, "weekly")}`);
      }
    });
    expect(text(d.getElementById("sc-t-cap"))).toContain(`Change is in cents from the week of ${formatShortDate(cols[1].period)}.`);
  });

  it("works out the same answer in the browser as the page did, for every price, week and number a driver types", () => {
    const p = live();
    expect(p.d.querySelector("#sc fieldset")!.hasAttribute("disabled")).toBe(false);
    expect(p.out()).toBe(first().answer);
    expect(p.used()).toBe(first().used);
    const some = [0, 1, 7, weeks.length - 1].map((i) => weeks[i]);
    for (const k of SURCHARGE_SERIES) {
      p.pick("sc-s", k);
      for (const w of some) {
        p.pick("sc-w", w.period);
        for (const base of ["1.25", "$2.5", "0", "6.2", "10", " 3.999 ", "1.2345", "1,3", "1.24949"]) {
          p.type("sc-b", base);
          for (const mpg of ["6", "6.5", "2", "20", "5.3", "6,5"]) {
            p.type("sc-m", mpg);
            const exp = want(k, w.period, w.values[k], base, mpg);
            expect(p.out(), `${k} ${w.period} ${base} ${mpg}`).toBe(exp.answer);
            expect(p.used(), `${k} ${w.period} ${base} ${mpg}`).toBe(exp.used);
          }
        }
      }
    }
  });

  it("says when EIA has no price for a week, the way the page would", () => {
    const old = weeks[3];
    const p = live(fakeStore().store, (d) => {
      const block = d.getElementById("sc-data")!;
      const data = JSON.parse(block.textContent!);
      data.p.R20[3] = null;
      block.textContent = JSON.stringify(data);
    });
    p.pick("sc-s", "R20");
    p.pick("sc-w", old.period);
    const exp = want("R20", old.period, null, "1.25", "6");
    expect(exp.answer).toBe(`There's no Midwest DOE price for the week of ${formatDate(old.period)}. Pick another week.`);
    expect(p.out()).toBe(exp.answer);
    expect(p.used()).toBe("");
  });

  it("shows a typed number's error once the field is left, takes it away once it's right, and keeps the answer's place", () => {
    const p = live();
    // half typed: no error yet, and no answer from a number that isn't one
    p.type("sc-m", "1");
    expect(p.error("sc-m")).toBe("");
    expect(p.field("sc-m").hasAttribute("aria-invalid")).toBe(false);
    expect(p.out()).toBe("");
    expect(p.d.getElementById("sc-out")).not.toBeNull();
    // left like that: the error says what to type, and the field says it's wrong
    p.type("sc-m", "1", true);
    expect(p.error("sc-m")).toBe(MPG_ERROR);
    expect(p.field("sc-m").getAttribute("aria-invalid")).toBe("true");
    // fixed: gone as soon as the number is right
    p.type("sc-m", "12");
    expect(p.error("sc-m")).toBe("");
    expect(p.field("sc-m").hasAttribute("aria-invalid")).toBe(false);
    expect(p.out()).toBe(want("NUS", latest.period, latest.values.NUS, "1.25", "12").answer);
    p.type("sc-m", "6");
    expect(p.out()).toBe(first().answer);
    for (const bad of ["", "abc", "12", "-1", "1.2345", "1,2,5"]) {
      p.type("sc-b", bad, true);
      expect(p.error("sc-b"), bad).toBe(BASE_ERROR);
      expect(p.field("sc-b").getAttribute("aria-invalid")).toBe("true");
      expect(p.out()).toBe("");
      expect(p.used()).toBe("");
    }
    p.type("sc-b", "$1.25");
    expect(p.error("sc-b")).toBe("");
    expect(p.field("sc-b").hasAttribute("aria-invalid")).toBe(false);
    expect(p.out()).toBe(first().answer);
  });

  it("says plainly when the price is at or under the base", () => {
    const p = live();
    p.type("sc-b", "10");
    expect(p.out()).toBe("No surcharge, since the price is at or under your base.");
    expect(p.used()).toMatch(/^U\.S\. DOE price \$\d\.\d{3}, week of [A-Z][a-z]{2} \d{1,2}, \d{4}\. Base \$10\.000, 6 MPG\.$/);
  });

  it("reads the answer out once it settles, not once for every key", () => {
    const p = live();
    const said = () => text(p.d.getElementById("sc-say"));
    expect(said()).toBe("");
    p.type("sc-b", "1");
    p.type("sc-b", "1.3");
    expect(said()).toBe("");
    p.type("sc-b", "1.35", true);
    expect(said()).toBe(p.out());
    expect(said()).toBe(want("NUS", latest.period, latest.values.NUS, "1.35", "6").answer);
    p.pick("sc-s", "R20");
    expect(said()).toBe(want("R20", latest.period, latest.values.R20, "1.35", "6").answer);
  });

  it("keeps the base and the MPG on this phone, and nothing else", () => {
    const phone = fakeStore();
    const p = live(phone.store);
    expect(phone.writes).toEqual([]);
    p.type("sc-b", "1.3");
    p.type("sc-m", "6.5");
    p.pick("sc-s", "R20");
    expect(phone.writes.length).toBeGreaterThan(0);
    expect(phone.writes.every((w) => w.startsWith("dailyfuel:surcharge="))).toBe(true);
    expect(JSON.parse(phone.data.get("dailyfuel:surcharge")!)).toEqual({ base: "1.3", mpg: "6.5" });
    // a half typed number is not kept
    const n = phone.writes.length;
    p.type("sc-m", "1");
    expect(phone.writes).toHaveLength(n);
    // the next visit starts from them
    const again = live(fakeStore({ "dailyfuel:surcharge": JSON.stringify({ base: "1.3", mpg: "6.5" }) }).store);
    expect(again.field("sc-b").value).toBe("1.3");
    expect(again.field("sc-m").value).toBe("6.5");
    expect(again.out()).toBe(want("NUS", latest.period, latest.values.NUS, "1.3", "6.5").answer);
  });

  it("keeps the page's own numbers when what's kept is junk or storage is blocked", () => {
    for (const kept of ["{", "null", "5", JSON.stringify({ base: "abc", mpg: 99 }), JSON.stringify({ base: "99", mpg: "1" })]) {
      const p = live(fakeStore({ "dailyfuel:surcharge": kept }).store);
      expect(p.field("sc-b").value, kept).toBe("1.25");
      expect(p.field("sc-m").value, kept).toBe("6");
      expect(p.out(), kept).toBe(first().answer);
      expect(p.error("sc-b") + p.error("sc-m"), kept).toBe("");
    }
    const blocked = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    const p = live(blocked);
    expect(p.out()).toBe(first().answer);
    p.type("sc-m", "6.5");
    expect(p.out()).toBe(want("NUS", latest.period, latest.values.NUS, "1.25", "6.5").answer);
  });

  it("is linked from where the site explains the DOE price", () => {
    const fold = doc(PAGES.ohio).querySelector("section[aria-labelledby=tax-title] details.more")!;
    expect(text(fold.querySelector("a[href='/surcharge/']"))).toBe("Work out a fuel surcharge");
    const about = doc(PAGES.about).querySelector("section[aria-labelledby=weekly] a[href='/surcharge/']")!;
    expect(text(about)).toBe("Work out a fuel surcharge");
    expect(text(about.parentElement)).toContain(DOE_LINE);
  });

  it("stays inside its budget: under 12 KB gzipped, its own script under 1.5 KB", () => {
    const page = html(PAGES.surcharge);
    expect(gz(page)).toBeLessThan(12 * 1024);
    expect(gz(inlineScripts(page).join("\n"))).toBeLessThan(3 * 1024);
    expect(gz(script(doc(PAGES.surcharge)))).toBeLessThan(1.5 * 1024);
  });

  it("keeps the phone's order and puts the DOE prices beside the calculator only on a wide screen", () => {
    const d = doc(PAGES.surcharge);
    const kids = Array.from(d.querySelectorAll("main > *")).filter((el) => el.tagName !== "SCRIPT" && el.tagName !== "NOSCRIPT");
    expect(kids.map((el) => (el.matches(".sc-head") ? "head" : el.matches("form#sc") ? "form" : el.matches(".sc-res") ? "answer"
      : el.matches("p.sc-tue") ? "tuesday" : el.matches("p.note") ? "what it is" : el.matches("section.sc-w[aria-labelledby=sc-t-h]") ? "prices" : el.tagName)))
      .toEqual(["head", "form", "answer", "tuesday", "what it is", "prices"]);
    // the wide layout is for screens only, so paper and phones keep one column
    const css = [...html(PAGES.surcharge).matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("");
    const wide = css.slice(css.indexOf("@media screen and (min-width:1024px){"));
    expect(wide).toMatch(/^@media screen and \(min-width:1024px\)\{main\{[^}]*display:grid/);
    expect(wide).toContain(".sc-w{grid-area:2/2/7}");
  });

  it("asks under the answer, in one plain line, who wants it every Tuesday, as a link to a real page", () => {
    const d = doc(PAGES.surcharge);
    const line = d.querySelector("main > p.sc-tue")!;
    expect(line.previousElementSibling!.matches(".sc-res")).toBe(true);
    const a = line.querySelector("a")!;
    expect(text(line)).toBe("Want this every Tuesday for your lanes and customers?");
    expect(a.getAttribute("href")).toBe("/tuesday/");
    // a page view is the signal, so nothing but the link: no script, no click handler
    expect(a.getAttributeNames().sort()).toEqual(["href"]);
  });
});

describe("the Tuesday fuel sheet page", () => {
  const page = () => html(PAGES.tuesday);

  it("says plainly it isn't built, what it would be, and asks who would use it", () => {
    const d = doc(PAGES.tuesday);
    expect(text(d.querySelector("h1"))).toBe("Tuesday fuel sheet");
    expect(text(d.querySelector("title"))).toBe("Tuesday fuel sheet | DailyFuel");
    const all = text(d.querySelector("main"));
    expect(all).toContain("This isn't built yet.");
    for (const part of ["DOE price for the region your contracts name", "fuel surcharge for each customer, by the mile or as a percent",
      "Fuel cost per load at your truck's miles per gallon", "net fuel price"]) expect(all).toContain(part);
    expect(all).toContain("How do you price fuel into your loads today?");
    // no promise it exists, no price for it, nothing called live or daily
    expect(all).not.toMatch(/\b(live|daily|subscribe|sign up now)\b/i);
  });

  it("sends a reply to a new GitHub issue with the title and three questions while there is no email, and says one is coming", () => {
    const d = doc(PAGES.tuesday);
    const a = Array.from(d.querySelectorAll("main a")).find((x) => x.getAttribute("href")!.startsWith(`${REPO_URL}/issues/new?`))!;
    expect(text(a)).toBe("Tell us on GitHub");
    const url = new URL(a.getAttribute("href")!);
    expect(url.searchParams.get("title")).toBe("I'd use the Tuesday fuel sheet");
    const [warn, ...asks] = url.searchParams.get("body")!.split("\n").filter(Boolean);
    // the issue says it is public above the questions, in case the page's line was missed
    expect(warn).toBe("Issues on GitHub are public, so leave out customer names and rates.");
    expect(asks).toHaveLength(3);
    expect(asks[0]).toMatch(/how many trucks/);
    expect(asks[1]).toMatch(/price fuel into your loads today/);
    expect(asks[2]).toMatch(/must the sheet show/);
    // and the page says so beside the link, before anyone answers in public
    expect(text(a.parentElement)).toBe(
      "Tell us on GitHub (a free account is needed). Issues on GitHub are public, so leave out customer names and rates. The questions are filled in for you.");
    expect(text(d.querySelector("main"))).toContain("We're choosing an email address for replies, so you can answer without an account soon.");
  });

  it("stays out of search results and the sitemap", () => {
    const d = doc(PAGES.tuesday);
    expect(d.querySelector('meta[name="robots"]')!.getAttribute("content")).toBe("noindex");
    expect(d.querySelector('link[rel="canonical"]')).toBeNull();
    const maps = readdirSync(dist).filter((f) => /^sitemap.*\.xml$/.test(f)).map((f) => readFileSync(resolve(dist, f), "utf8")).join("");
    expect(maps).toContain("/surcharge/");
    expect(maps).not.toContain("/tuesday/");
    expect(page()).not.toMatch(/<script(?![^>]*(type="application\/(ld\+)?json"|src="\/_vercel))[^>]*>[^<]*fetch\(/);
  });
});
