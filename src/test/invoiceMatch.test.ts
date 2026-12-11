import { describe, expect, it } from "vitest";
import { classify, numberKey, vendorSimilar } from "../../supabase/functions/google-intake/match";

const known = [{ vendor: "Integrate Build", number: "App 12", amount: 1075596.45, label: "Integrate Build App 12" }];

describe("invoice matching", () => {
  it("treats vendor name variations as the same vendor", () => {
    expect(vendorSimilar("Cincinnati Insurance Co.", "The Cincinnati Insurance Company")).toBe(true);
    expect(vendorSimilar("KV Land", "JD Telecom")).toBe(false);
  });
  it("normalises invoice numbers", () => {
    expect(numberKey("Invoice #00123")).toBe("123");
  });
  it("matches the same number and amount", () => {
    expect(classify({ vendor: "Integrate Build LLC", number: "App 12", amount: 1075596.45 }, known).kind).toBe("matched");
  });
  it("flags the same vendor with the same amount or number", () => {
    expect(classify({ vendor: "Integrate Build", number: "App 13", amount: 1075596.45 }, known).kind).toBe("possible_duplicate");
    expect(classify({ vendor: "Integrate Build", number: "App 12", amount: 5 }, known).kind).toBe("possible_duplicate");
  });
  it("passes a new invoice", () => {
    expect(classify({ vendor: "Integrate Build", number: "App 13", amount: 500 }, known).kind).toBe("new");
  });
  it("finds an invoice number quoted in a draw line", () => {
    const line = [{ vendor: "Amex", number: null, amount: 52, text: "Invoice HIR01574755", label: "Draw 12" }];
    expect(classify({ vendor: "Hireology", number: "HIR01574755", amount: 52 }, line).kind).toBe("matched");
  });
  it("matches the same vendor and amount when the number is missing or looser", () => {
    const rec = [{ vendor: "Life Fitness", number: null, amount: 49978.96, label: "draw line 102 (Life Fitness)" }];
    expect(classify({ vendor: "Life Fitness", number: "8472570", amount: 49978.96 }, rec).kind).toBe("matched");
    const inv = [{ vendor: "Active Plumbing Supply", number: "S4453062", amount: 107637.78, label: "invoice" }];
    expect(classify({ vendor: "Active Plumbing Supply BR1", number: "S4453062.003", amount: 107637.78 }, inv).kind).toBe("matched");
  });
  it("does not treat a recurring charge as filed without its number", () => {
    const fees = [
      { vendor: "Witness Development", number: null, amount: 7500, label: "draw line 1" },
      { vendor: "Witness Development", number: null, amount: 7500, label: "draw line 2" },
    ];
    expect(classify({ vendor: "Witness Development", number: "1264", amount: 7500 }, fees).kind).not.toBe("matched");
  });
  it("keeps same-amount bills with different numbers apart", () => {
    const rec = [{ vendor: "Michele's Cleaning Services", number: "INVLE40", amount: 125, label: "invoice INVLE40" }];
    expect(classify({ vendor: "Michele's Cleaning Services LLC", number: "INVLE41", amount: 125 }, rec).kind).toBe("possible_duplicate");
  });
});
