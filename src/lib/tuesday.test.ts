import { describe, expect, it } from "vitest";
import { TUESDAY_PUBLIC, TUESDAY_QUESTIONS, TUESDAY_TITLE, tuesdayReply } from "./tuesday.ts";

describe("where a Tuesday reply goes", () => {
  it("opens a GitHub issue that says it is public above the three questions", () => {
    const url = new URL(tuesdayReply(null, "https://github.com/example/repo"));
    expect(`${url.origin}${url.pathname}`).toBe("https://github.com/example/repo/issues/new");
    expect(url.searchParams.get("title")).toBe(TUESDAY_TITLE);
    expect(url.searchParams.get("body")).toBe(`${TUESDAY_PUBLIC}\n\n${TUESDAY_QUESTIONS.map((q) => `${q}\n\n`).join("")}`);
    expect(TUESDAY_PUBLIC).toBe("Issues on GitHub are public, so leave out customer names and rates.");
  });

  it("emails the questions alone, since an email isn't public", () => {
    const url = new URL(tuesdayReply("fuel@example.org", "https://github.com/example/repo"));
    expect(url.protocol).toBe("mailto:");
    expect(url.searchParams.get("subject")).toBe(TUESDAY_TITLE);
    expect(url.searchParams.get("body")).toBe(TUESDAY_QUESTIONS.map((q) => `${q}\n\n`).join(""));
  });
});
