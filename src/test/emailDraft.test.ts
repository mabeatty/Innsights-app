import { describe, it, expect } from "vitest";
import { addresses, gmailLink } from "@/components/draws/emailDraft";

describe("email drafts", () => {
  it("keeps only real addresses", () => {
    expect(addresses("A@x.com; b@y.co, not-an-address,")).toEqual(["a@x.com", "b@y.co"]);
  });
  it("fills a Gmail compose window and keeps line breaks and symbols", () => {
    const url = new URL(gmailLink({ to: "a@x.com", cc: "", subject: "Draw 9 & 10", body: "Hi,\n\n$5 + tax" }, "me@x.com"));
    expect(url.searchParams.get("su")).toBe("Draw 9 & 10");
    expect(url.searchParams.get("body")).toBe("Hi,\n\n$5 + tax");
    expect(url.searchParams.get("authuser")).toBe("me@x.com");
  });
});
