import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import JSZip from "jszip";
import { buildAiaWorkbook, type AiaLine } from "./aiaWorkbook";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { lenderCode, lenderLines, vendorInvoiceNumber } from "./lenderLayout";

const line = (code: string, costType: string, scheduled: number, previous = 0, thisPeriod = 0, retainage = 0): AiaLine => ({
  code, name: `Line ${code} & co`, costType, scheduled, previous, thisPeriod, materials: 0, retainage,
});

describe("buildAiaWorkbook", () => {
  it("gives every budget line a row and holds retainage from earlier draws", async () => {
    const lines = [
      { ...line("01", "hard", 1000, 400, 100, 50), changeOrder: -100 },
      line("14.1", "hard", 500, 0, 200),
      line("72c", "soft", 2000, 1000, 0, 25),
    ];
    const bytes = await buildAiaWorkbook(readFileSync("public/templates/AIA_G702_703.xlsx"), {
      ownerName: "Owner", projectName: "Project", applicationNo: "13", periodTo: "2026-12-31",
      contractorName: "GC", architectName: "", contractDate: "", projectNumber: "",
      retainagePctWork: "10", retainagePctMaterials: "10",
      previousCertificates: 1325, netChangeOrders: 0, lines,
      invoices: Array.from({ length: 140 }, (_, i) => ({
        vendor: `V${i}`, invoiceNumber: String(i), invoiceDate: "2026-12-01", item: i ? "14.1" : "01",
        costType: "Vendor Invoice", amount: i === 0 ? 100 : i === 1 ? 200 : 0, retainage: 0,
      })),
    });
    if (process.env.AIA_OUT) writeFileSync(process.env.AIA_OUT, bytes);

    const zip = await JSZip.loadAsync(bytes);
    const s702 = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    const s703 = await zip.file("xl/worksheets/sheet2.xml")!.async("string");
    const cached = (ref: string) => Number(s702.match(new RegExp(`<c r="${ref}"[^>]*>(?:<f>[^<]*</f>)?<v>([^<]*)</v>`))![1]);

    expect(s703).toContain(">14.1<");
    expect(s703).toContain(">72c<");
    expect(s703).toContain("REVISED SCHEDULED VALUE");
    expect(s703).toMatch(/<c r="K3"[^>]*t="inlineStr"><is><t>13</);
    // The change order revises the 703 line but leaves the 702 contract sum alone.
    expect(cached("J20")).toBe(3500);
    expect(cached("J21")).toBe(1700);
    expect(cached("J27")).toBe(75);
    expect(cached("J33")).toBe(300);
    expect(zip.file("xl/calcChain.xml")).toBeNull();
  });
});

describe("lender layout", () => {
  it("drops unused lines, ends hard costs with the contingency and prefers the vendor's invoice number", () => {
    const l = (name: string, costType: string, scheduled: number) => ({ name, costType, scheduled, previous: 0, thisPeriod: 0, materials: 0 });
    expect(lenderLines([l("Contingency GC", "hard", 5), l("Unused", "hard", 0), l("HVAC", "hard", 1)]).map((x) => x.name))
      .toEqual(["HVAC", "Contingency GC"]);
    expect(lenderCode("01")).toBe("1");
    expect(vendorInvoiceNumber({ description: "Invoice 15040 - Pete", transaction_number: 7 }, new Map())).toBe("15040");
  });
});

describe("fetchAllRows", () => {
  it("reads past the 1,000-row page", async () => {
    const all = Array.from({ length: 2300 }, (_, i) => i);
    const { data } = await fetchAllRows(() => ({ range: async (a: number, b: number) => ({ data: all.slice(a, b + 1), error: null }) }));
    expect(data).toHaveLength(2300);
  });
});
