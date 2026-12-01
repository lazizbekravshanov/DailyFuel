import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadRawData, type StaleTax, type TaxFile } from "./data.ts";
import {
  currentTax, formatCpg, inSentence, newestRate, ordinal, quoteCpg, rankLabel, sinceLabel, spokenCpg,
  taxSourceLine, taxViews, taxVintage, toMils,
} from "./tax.ts";

/** An out of date entry the way the file holds one, with a made up source. */
const stale = (note: string, until?: string): StaleTax => ({
  note, sources: ["https://example.org/rates"], checked: "2026-12-01", ...(until ? { until } : {}),
});

function file(
  states: Record<string, number | null>,
  notes: Record<string, string> = {},
  extra: { effective?: Record<string, string | null>; out_of_date?: Record<string, StaleTax> } = {},
): TaxFile {
  const effective = extra.effective ??
    Object.fromEntries(Object.entries(states).map(([code, v]) => [code, v === null ? null : "2024-01-01"]));
  return {
    schema: "dailyfuel/state-diesel-tax/2",
    source: "FHWA Highway Statistics, table MF-121T",
    source_url: "https://www.fhwa.dot.gov/policyinformation/statistics/2024/xls/mf121t.xlsx",
    reporting_period: "2024",
    published: "2025-10-16",
    fetched_at: "2026-09-17T12:17:03Z",
    federal_cpg: 24.4,
    states,
    effective,
    out_of_date: extra.out_of_date ?? {},
    notes,
    scope: "This counts state taxes charged by the gallon. Sales taxes, local fuel taxes and some other state taxes on fuel aren't in it, so what you pay can be more.",
  };
}

describe("cents a gallon", () => {
  it("keeps one decimal on whole cents", () => {
    expect(formatCpg(30)).toBe("30.0¢");
    expect(formatCpg(8)).toBe("8.0¢");
    expect(formatCpg(74.1)).toBe("74.1¢");
  });

  it("shows hundredths where FHWA has them instead of rounding them off", () => {
    expect(formatCpg(46.85)).toBe("46.85¢");
    expect(formatCpg(23.55)).toBe("23.55¢");
    expect(formatCpg(29.75)).toBe("29.75¢");
    expect(formatCpg(32.299)).toBe("32.299¢");
    expect(formatCpg(74.099999999999994)).toBe("74.1¢");
  });

  it("drops the unit in a table cell, where the head says TAX ¢", () => {
    expect(quoteCpg(30)).toBe("30.0");
    expect(quoteCpg(46.85)).toBe("46.85");
    expect(quoteCpg(74.1)).toBe("74.1");
  });

  it("counts in thousandths of a cent so sums are exact", () => {
    expect(toMils(46.85)).toBe(46850);
    expect(toMils(24.4)).toBe(24400);
    expect(toMils(0.1) + toMils(0.2)).toBe(300);
  });

  it("says it out loud without a pointless tenth", () => {
    expect(spokenCpg(30)).toBe("30 cents a gallon");
    expect(spokenCpg(46.85)).toBe("46.85 cents a gallon");
    expect(spokenCpg(74.1)).toBe("74.1 cents a gallon");
  });
});

describe("ordinals", () => {
  it("handles the teens and the ones", () => {
    expect([1, 2, 3, 4, 5, 11, 12, 13, 21, 22, 23, 50, 51, 101, 111].map(ordinal)).toEqual([
      "1st", "2nd", "3rd", "4th", "5th", "11th", "12th", "13th", "21st", "22nd", "23rd",
      "50th", "51st", "101st", "111th",
    ]);
  });
});

describe("tax views", () => {
  const tax = file({ PA: 74.1, IN: 59, OH: 47, AL: 30, AZ: 26, AK: 8 });
  const views = taxViews(tax);

  it("adds the federal rate exactly", () => {
    expect(views.get("AL")!.total).toBe(54.4);
    expect(views.get("AK")!.total).toBe(32.4);
    expect(formatCpg(views.get("PA")!.total!)).toBe("98.5¢");
  });

  it("never loses a cent to float addition", () => {
    const odd = taxViews(file({ MD: 46.85, GA: 36.2 }));
    expect(odd.get("MD")!.total).toBe(71.25);
    expect(formatCpg(odd.get("MD")!.total!)).toBe("71.25¢");
    expect(odd.get("GA")!.total).toBe(60.6);
  });

  it("ranks the highest rate first", () => {
    expect(views.get("PA")!.rank).toBe(1);
    expect(views.get("AK")!.rank).toBe(6);
    expect(views.get("PA")!.ranked).toBe(6);
  });

  it("gives tied rates the same rank and skips the next one", () => {
    const tied = taxViews(file({ A1: 50, A2: 40, A3: 40, A4: 30 }));
    expect([tied.get("A1")!.rank, tied.get("A2")!.rank, tied.get("A3")!.rank, tied.get("A4")!.rank])
      .toEqual([1, 2, 2, 4]);
  });

  it("ties on the value, not on the float spelling", () => {
    const tied = taxViews(file({ A1: 30, A2: 30.0, A3: 29.999 }));
    expect(tied.get("A1")!.rank).toBe(1);
    expect(tied.get("A2")!.rank).toBe(1);
    expect(tied.get("A3")!.rank).toBe(3);
  });

  it("leaves a state with no published rate out of the ranking", () => {
    const some = taxViews(file({ PA: 74.1, DC: null, AK: 8 }));
    expect(some.get("DC")).toMatchObject({ state: null, total: null, rank: null, ranked: 2 });
    expect(some.get("AK")!.rank).toBe(2);
  });

  it("carries the note for the states that have one", () => {
    const noted = taxViews(file({ AZ: 26, OH: 47 }, { AZ: "Arizona's rate here is the truck rate." }));
    expect(noted.get("AZ")!.note).toBe("Arizona's rate here is the truck rate.");
    expect(noted.get("OH")!.note).toBeNull();
  });

  it("carries when each rate took effect", () => {
    const dated = taxViews(file({ UT: 31, KY: 23.4, DC: null }, {}, {
      effective: { UT: "2021-01-01", KY: "2024-10-01", DC: null },
    }));
    expect(dated.get("KY")!.since).toBe("2024-10-01");
    expect(sinceLabel(dated.get("KY")!)).toBe("Rate set October 2024");
    expect(sinceLabel(dated.get("UT")!)).toBe("Rate set January 2021");
    expect(sinceLabel(dated.get("DC")!)).toBeNull();
  });

  it("leaves an out of date rate out of the total and the ranking", () => {
    // FHWA's Utah row is 31 cents from 2021. Ranked, it would sit above Ohio's
    // 30 and push Ohio down a place with a wrong number.
    const views = taxViews(file({ PA: 74.1, UT: 31, OH: 30, AK: 8 }, {}, { out_of_date: { UT: stale("Utah changed it.") } }));
    expect(views.get("UT")).toMatchObject({ state: 31, total: null, rank: null, outOfDate: true, ranked: 3, stale: "Utah changed it.", note: null });
    expect(views.get("OH")!.rank).toBe(2);
    expect(views.get("OH")!.total).toBe(54.4);
    expect(views.get("PA")).toMatchObject({ outOfDate: false, stale: null });
  });

  it("keeps what a state changed apart from the note on what its figure covers", () => {
    const views = taxViews(file({ AZ: 26 }, { AZ: "The truck rate." }, { out_of_date: { AZ: stale("Arizona changed it.") } }));
    expect(views.get("AZ")).toMatchObject({ stale: "Arizona changed it.", note: "The truck rate.", outOfDate: true });
  });
});

describe("a change that ends", () => {
  // Ohio's tax holiday runs through January 2, 2027; FHWA's 47 cents is right again after it
  const holiday = file({ PA: 74.1, OH: 47, MO: 27, AK: 8 }, {}, {
    out_of_date: { OH: stale("Ohio's diesel tax is suspended.", "2027-01-02"), MO: stale("Missouri raised it.") },
  });

  it("stays out of date through its last day", () => {
    for (const day of ["2026-12-01", "2027-01-01", "2027-01-02"]) {
      const kept = currentTax(holiday, day);
      expect(Object.keys(kept.out_of_date), day).toEqual(["OH", "MO"]);
      expect(taxViews(kept).get("OH"), day).toMatchObject({ outOfDate: true, stale: "Ohio's diesel tax is suspended.", rank: null });
    }
  });

  it("drops the note at the first build after it ends, and ranks the state again on the federal figure", () => {
    const after = currentTax(holiday, "2027-01-03");
    expect(Object.keys(after.out_of_date)).toEqual(["MO"]);
    const oh = taxViews(after).get("OH")!;
    expect(oh).toMatchObject({ outOfDate: false, stale: null, state: 47, total: 71.4, rank: 2, ranked: 3 });
    // one with no end stays until someone takes it off the list
    expect(taxViews(currentTax(holiday, "2031-06-30")).get("MO")!.stale).toBe("Missouri raised it.");
    // the file read from disk isn't changed, only the copy the build renders
    expect(Object.keys(holiday.out_of_date)).toEqual(["OH", "MO"]);
  });

  it("hands back the same file when nothing has ended", () => {
    expect(currentTax(holiday, "2026-12-01")).toBe(holiday);
  });
});

describe("a holiday on top of a lasting change", () => {
  // Georgia's suspension runs through December 30, 2026, but FHWA's 36.2 cents
  // stays wrong after it, so only the holiday ends and the entry stays
  const standing = "Georgia adjusts its diesel tax every January, and raised it in January 2025 and January 2026.";
  const off = "Georgia's diesel tax is suspended through December 30, 2026.";
  const ga = file({ PA: 74.1, GA: 36.2, AK: 8 }, {}, {
    out_of_date: { GA: { ...stale(standing), holiday: { note: off, until: "2026-12-30" } } },
  });

  it("shows the holiday first, through its last day, and leaves the state unranked", () => {
    for (const day of ["2026-12-01", "2026-12-30"]) {
      const view = taxViews(currentTax(ga, day)).get("GA")!;
      expect(view, day).toMatchObject({ outOfDate: true, stale: `${off} ${standing}`, rank: null, total: null, ranked: 2 });
      expect(taxSourceLine(view, "Georgia", "2024"), day).toBe(`${off} ${standing} So the federal 2024 rate isn't shown or ranked here.`);
    }
    expect(currentTax(ga, "2026-12-30")).toBe(ga);
  });

  it("drops only the holiday after it ends: the standing note stays and the state stays unranked", () => {
    const after = currentTax(ga, "2026-12-31");
    expect(Object.keys(after.out_of_date)).toEqual(["GA"]);
    expect(after.out_of_date.GA).toEqual(stale(standing));
    expect(taxViews(after).get("GA")).toMatchObject({ outOfDate: true, stale: standing, rank: null, total: null, ranked: 2 });
    expect(taxSourceLine(taxViews(after).get("GA")!, "Georgia", "2024")).toBe(`${standing} So the federal 2024 rate isn't shown or ranked here.`);
    // the file read from disk keeps its holiday
    expect(ga.out_of_date.GA.holiday!.until).toBe("2026-12-30");
  });
});

describe("where the figure comes from", () => {
  const views = taxViews(file({ TN: 27, MO: 27, DC: null }, {}, {
    out_of_date: { MO: stale("Missouri raised its diesel tax to 29.5 cents on July 1, 2025.") },
  }));

  it("says the federal table, and that the state may have changed it since", () => {
    expect(taxSourceLine(views.get("TN")!, "Tennessee", "2024")).toBe("From the federal 2024 table. Tennessee may have changed its rate since.");
  });

  it("says what an out of date state changed instead", () => {
    expect(taxSourceLine(views.get("MO")!, "Missouri", "2024")).toBe(
      "Missouri raised its diesel tax to 29.5 cents on July 1, 2025. So the federal 2024 rate isn't shown or ranked here.");
  });

  it("says when the table has no rate", () => {
    expect(taxSourceLine(views.get("DC")!, "DC", "2024")).toBe("The federal 2024 table has no diesel rate for DC.");
  });
});

describe("labels", () => {
  it("says where a state ranks", () => {
    const views = taxViews(file({ PA: 74.1, IN: 59, OH: 47, AL: 30, AZ: 26, AK: 8 }));
    expect(rankLabel(views.get("IN")!)).toBe("2nd highest");
    expect(rankLabel(views.get("OH")!)).toBe("3rd highest");
  });

  it("counts from the low end when that's nearer, and names the ends", () => {
    const views = taxViews(file({ PA: 74.1, IN: 59, OH: 47, AL: 30, AZ: 26, AK: 8 }));
    expect(rankLabel(views.get("PA")!)).toBe("Highest");
    expect(rankLabel(views.get("AZ")!)).toBe("2nd lowest");
    expect(rankLabel(views.get("AK")!)).toBe("Lowest");
  });

  it("shares the low end on a tie", () => {
    const views = taxViews(file({ A1: 50, A2: 40, A3: 8, A4: 8 }));
    expect(rankLabel(views.get("A3")!)).toBe("Lowest");
    expect(rankLabel(views.get("A4")!)).toBe("Lowest");
  });

  it("has no rank line for a state with no rate", () => {
    const views = taxViews(file({ PA: 74.1, DC: null }));
    expect(rankLabel(views.get("DC")!)).toBeNull();
  });

  // spokenRank and rankedNote went with the road sign's tax panel: the paper
  // terminal's RANK box says "of 49 with a current rate" itself

  it("gives DC its article in a sentence and leaves states alone", () => {
    expect(inSentence("District of Columbia")).toBe("the District of Columbia");
    expect(inSentence("Ohio")).toBe("Ohio");
  });

  it("dates the figures by the newest rate in them, not the day FHWA published", () => {
    const tax = file({ UT: 31, KY: 23.4, DC: null }, {}, {
      effective: { UT: "2021-01-01", KY: "2024-10-01", DC: null },
    });
    expect(newestRate(tax)).toBe("2024-10-01");
    expect(taxVintage(tax)).toBe(
      "The newest rate in the federal 2024 table took effect in October 2024, and many states change their rate every year.");
    expect(taxVintage(tax)).not.toContain("2025");
    // plain words for drivers: no agency initials
    expect(taxVintage(tax)).not.toContain("FHWA");
  });
});

describe("the tax file on disk", () => {
  // Copies of data/ with one thing changed, so the loader's checks run against
  // the real file shape. Nothing here writes inside the repo.
  const made: string[] = [];
  function copyOfData(edit?: (doc: Record<string, any>) => void, remove = false): string {
    const dir = mkdtempSync(join(tmpdir(), "dailyfuel-tax-"));
    made.push(dir);
    cpSync("data", dir, { recursive: true });
    const path = join(dir, "taxes", "state_diesel_tax.json");
    if (remove) rmSync(path);
    else if (edit) {
      const doc = JSON.parse(readFileSync(path, "utf8"));
      edit(doc);
      writeFileSync(path, JSON.stringify(doc));
    }
    return dir;
  }
  afterAll(() => made.forEach((d) => rmSync(d, { recursive: true, force: true })));

  it("loads the committed FHWA file", () => {
    const { tax } = loadRawData("data");
    expect(tax).not.toBeNull();
    expect(Object.keys(tax!.states)).toHaveLength(51);
    expect(tax!.federal_cpg).toBe(24.4);
    expect(tax!.states.PA).toBe(74.1);
    expect(tax!.states.DC).toBeNull();
    expect(tax!.scope.length).toBeGreaterThan(0);
    expect(Object.keys(tax!.out_of_date)).toEqual([
      "AL", "CA", "CT", "FL", "GA", "IL", "IN", "MD", "MI", "MN", "MS", "MO", "NE", "NJ", "NC", "OH", "RI", "UT", "VA", "WA",
    ]);
    expect(tax!.effective.MN).toBe("2012-07-01");
    expect(tax!.effective.UT).toBe("2021-01-01");
    // the federal numbers stay the federal table's; only the notes say what changed
    expect(tax!.states.MO).toBe(27);
    expect(tax!.out_of_date.MO.note).toBe("Missouri raised its diesel tax to 29.5 cents on July 1, 2025.");
    expect(tax!.out_of_date.OH.until).toBe("2027-01-02");
    // Georgia's suspension is a holiday on an entry with no end, since FHWA's 36.2 stays wrong after it
    expect(tax!.out_of_date.GA.holiday).toEqual({ note: "Georgia's diesel tax is suspended through December 30, 2026.", until: "2026-12-30" });
    expect(tax!.out_of_date.GA.until).toBeUndefined();
    for (const [code, e] of Object.entries(tax!.out_of_date)) {
      expect(e.sources.length, code).toBeGreaterThan(0);
      expect(e.note, code).not.toMatch(/[–—]| - /);
      if (e.holiday) expect(e.holiday.note, code).not.toMatch(/[–—]| - /);
      expect(tax!.notes[code], code).toBeUndefined();
    }
  });

  it("ranks the real file without the stale rates", () => {
    const views = taxViews(currentTax(loadRawData("data").tax!, "2026-12-01"));
    for (const code of ["UT", "MN", "MO", "OH"]) expect(views.get(code)!.rank, code).toBeNull();
    // 51 less DC, which has no rate, and the 20 out of date
    expect(views.get("PA")!.ranked).toBe(30);
    expect(rankLabel(views.get("PA")!)).toBe("Highest");
    expect(rankLabel(views.get("AK")!)).toBe("Lowest");
  });

  it("ranks Ohio again once its tax holiday is over", () => {
    const views = taxViews(currentTax(loadRawData("data").tax!, "2027-01-03"));
    expect(views.get("OH")).toMatchObject({ outOfDate: false, stale: null, state: 47 });
    expect(views.get("PA")!.ranked).toBe(31);
  });

  it("says Georgia's tax is suspended through December 30, 2026, then keeps its standing note and leaves it unranked", () => {
    const tax = loadRawData("data").tax!;
    const standing = tax.out_of_date.GA.note;
    for (const day of ["2026-12-01", "2026-12-30"]) {
      const ga = taxViews(currentTax(tax, day)).get("GA")!;
      expect(ga.stale, day).toBe(`Georgia's diesel tax is suspended through December 30, 2026. ${standing}`);
      expect(ga, day).toMatchObject({ outOfDate: true, rank: null, total: null });
    }
    const after = taxViews(currentTax(tax, "2026-12-31"));
    expect(after.get("GA")).toMatchObject({ outOfDate: true, stale: standing, rank: null, total: null, state: 36.2 });
    // never ranked again on FHWA's 36.2 cents
    expect(after.get("PA")!.ranked).toBe(30);
  });

  it("keeps tax out of the price snapshot", () => {
    const { latest } = loadRawData("data");
    for (const row of latest.states) expect(Object.keys(row)).not.toContain("tax");
  });

  it("builds without it", () => {
    expect(loadRawData(copyOfData(undefined, true)).tax).toBeNull();
  });

  it("refuses a rate left in dollars", () => {
    // FHWA's sheet has Massachusetts as 0.24. The file must hold 24.
    expect(() => loadRawData(copyOfData((d) => { d.states.MA = 0.24; }))).toThrow(/state_diesel_tax\.json/);
  });

  it("refuses a file missing a state", () => {
    expect(() => loadRawData(copyOfData((d) => { delete d.states.OH; }))).toThrow(/state_diesel_tax\.json/);
  });

  it("refuses an out of date state with no note saying why, or no source", () => {
    expect(() => loadRawData(copyOfData((d) => { d.out_of_date.UT.note = "  "; }))).toThrow(/UT out of date without a note/);
    expect(() => loadRawData(copyOfData((d) => { delete d.out_of_date.UT.note; }))).toThrow(/state_diesel_tax\.json/);
    expect(() => loadRawData(copyOfData((d) => { d.out_of_date.UT.sources = []; }))).toThrow(/state_diesel_tax\.json/);
    expect(() => loadRawData(copyOfData((d) => { d.out_of_date.XX = d.out_of_date.UT; }))).toThrow(/state_diesel_tax\.json/);
  });

  it("refuses an end date that isn't a date, or comes before the change was checked", () => {
    expect(() => loadRawData(copyOfData((d) => { d.out_of_date.OH.until = "soon"; }))).toThrow(/state_diesel_tax\.json/);
    expect(() => loadRawData(copyOfData((d) => { d.out_of_date.OH.until = "2026-01-01"; }))).toThrow(/OH out of date until 2026-01-01/);
  });

  it("refuses a holiday with no note, no end, an end before it was checked, or an end after its entry's", () => {
    expect(() => loadRawData(copyOfData((d) => { d.out_of_date.GA.holiday.note = " "; }))).toThrow(/holiday for GA without a note/);
    expect(() => loadRawData(copyOfData((d) => { delete d.out_of_date.GA.holiday.until; }))).toThrow(/state_diesel_tax\.json/);
    expect(() => loadRawData(copyOfData((d) => { d.out_of_date.GA.holiday.until = "soon"; }))).toThrow(/state_diesel_tax\.json/);
    expect(() => loadRawData(copyOfData((d) => { d.out_of_date.GA.holiday.extra = 1; }))).toThrow(/state_diesel_tax\.json/);
    expect(() => loadRawData(copyOfData((d) => { d.out_of_date.GA.holiday.until = "2026-01-01"; }))).toThrow(/holiday for GA until 2026-01-01/);
    expect(() => loadRawData(copyOfData((d) => { d.out_of_date.OH.holiday = { note: "Ohio.", until: "2027-02-01" }; }))).toThrow(/holiday for OH that outlasts its entry/);
  });

  it("refuses the old file shape, where out of date was a bare list", () => {
    expect(() => loadRawData(copyOfData((d) => { d.out_of_date = ["MN", "UT"]; }))).toThrow(/state_diesel_tax\.json/);
  });

  it("refuses a rate with no effective date", () => {
    expect(() => loadRawData(copyOfData((d) => { d.effective.OH = null; }))).toThrow(/OH with a rate and an effective date/);
  });

  it("refuses a file without the line about what it counts", () => {
    expect(() => loadRawData(copyOfData((d) => { delete d.scope; }))).toThrow(/scope/);
  });
});
