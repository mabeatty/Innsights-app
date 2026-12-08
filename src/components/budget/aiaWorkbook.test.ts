import { describe, it, expect } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import JSZip from "jszip";
import { buildAiaWorkbook, type AiaLine } from "./aiaWorkbook";
import { fetchAllRows } from "@/lib/fetchAllRows";

const line = (code: string, costType: string, scheduled: number, previous = 0, thisPeriod = 0, retainage = 0): AiaLine => ({
  code, name: `Line ${code} & co`, costType, scheduled, previous, thisPeriod, materials: 0, retainage,
});

describe("buildAiaWorkbook", () => {
  it("gives every budget line a row and holds retainage from earlier draws", async () => {
    const lines = [
      line("01", "hard", 1000, 400, 100, 50),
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
    expect(cached("J20")).toBe(3500);
    expect(cached("J21")).toBe(1700);
    expect(cached("J27")).toBe(75);
    expect(cached("J33")).toBe(300);
    expect(zip.file("xl/calcChain.xml")).toBeNull();
  });
});

describe("fetchAllRows", () => {
  it("reads past the 1,000-row page", async () => {
    const all = Array.from({ length: 2300 }, (_, i) => i);
    const { data } = await fetchAllRows(() => ({ range: async (a: number, b: number) => ({ data: all.slice(a, b + 1), error: null }) }));
    expect(data).toHaveLength(2300);
  });
});
