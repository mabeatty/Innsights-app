import { describe, expect, it } from "vitest";
import { chunk, delayQuery, messageKey, parseVerdicts, plainText, worthKeeping } from "../../../../supabase/functions/schedule-signals/logic";

const enc = (s: string) => Buffer.from(s).toString("base64url");

describe("schedule signal helpers", () => {
  it("builds a search that needs the project name and delay language", () => {
    const q = delayQuery(["Intech", "Intech Park"], 14);
    expect(q).toContain("newer_than:14d");
    expect(q).toContain('"Intech" OR "Intech Park"');
    expect(q).toContain("delayed");
    expect(delayQuery([" ", ""])).toBe("");
  });

  it("reads plain text, falls back to html, and drops quoted replies", () => {
    expect(plainText({ mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: enc("Switchgear is 4 weeks late.\n\nOn Mon, Dec 8, 2026 at 9:00 AM Bob wrote:\n> old stuff") } }] }))
      .toBe("Switchgear is 4 weeks late.");
    expect(plainText({ mimeType: "text/html", body: { data: enc("<p>Hello&nbsp;<b>there</b></p>") } })).toBe("Hello there");
  });

  it("keeps only well-formed answers about emails and tasks it was given", () => {
    const text = `noise [
      {"id":"a","delay":true,"item":"Switchgear","task_id":"t1","days":28,"new_date":"2027-02-01","summary":"Switchgear delivery slips four weeks.","confidence":"high"},
      {"id":"zzz","delay":true,"summary":"invented","confidence":"high"},
      {"id":"b","delay":true,"task_id":"nope","days":-5,"new_date":"soon","summary":"Something late","confidence":"low"},
      {"id":"c","delay":false,"summary":"","confidence":"high"}
    ] trailing`;
    const out = parseVerdicts(text, new Set(["a", "b", "c"]), new Set(["t1"]));
    expect(out.map((v) => v.id)).toEqual(["a", "b", "c"]);
    expect(out[0]).toMatchObject({ taskId: "t1", days: 28, newDate: "2027-02-01", confidence: "high" });
    expect(out[1]).toMatchObject({ taskId: null, days: 0, newDate: null, confidence: "low" });
    expect(out.filter(worthKeeping).map((v) => v.id)).toEqual(["a"]);
    expect(parseVerdicts("not json", new Set(["a"]), new Set())).toEqual([]);
  });

  it("chunks lists and keys the same email the same way across mailboxes", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    const a = messageKey({ at: 1, from: "Bob <b@x.com>", subject: "Re: Switchgear" });
    expect(a).toBe(messageKey({ at: 1, from: "bob  <b@x.com>", subject: "re: switchgear" }));
  });
});
