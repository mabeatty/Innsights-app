import { describe, expect, it } from "vitest";
import {
  contractTypeFor, findContract, isBackupCo, nameKey, nextCoNumber, nextContractNumber, parentContract, placeQuote, worthReading,
  type ExistingContract, type QuoteRow,
} from "../../supabase/functions/contract-intake/logic";

const c = (over: Partial<ExistingContract>): ExistingContract => ({
  id: "c1", vendor_key: "moment construction", amount: 13441755.58, contract_number: "AH2-002", contract_type: "Prime", has_document: true, file_name: null, ...over,
});

describe("which files are read", () => {
  it("reads contract-looking PDFs and skips the rest", () => {
    expect(worthReading("AIA Construction Contract - Fully Executed.pdf")).toBe(true);
    expect(worthReading("PO 4412 HotelSigns.pdf")).toBe(true);
    expect(worthReading("Change Order 3 - Moment.pdf")).toBe(true);
    expect(worthReading("Katom Quote 929990.pdf")).toBe(true);
    expect(worthReading("Moment Invoice 12.pdf")).toBe(false);
    expect(worthReading("Unconditional Lien Waiver - Draw 9.pdf")).toBe(false);
    expect(worthReading("Contract Insurance Certificate.pdf")).toBe(false);
    expect(worthReading("Proposal.docx")).toBe(false);
    expect(worthReading("Combined Contractor Billings.pdf")).toBe(false);
    expect(worthReading("00 217_Cooperative Agreement _Exhibit D-Appendix I_Draw 5_Executed.pdf")).toBe(false);
    expect(worthReading("Contractor Agreement - Executed.pdf")).toBe(true);
  });
});

describe("contract type and number", () => {
  it("maps who the vendor is to the contract type", () => {
    expect(contractTypeFor("gc", "contract")).toBe("Prime");
    expect(contractTypeFor("direct_consultant", "contract")).toBe("Owner-Direct");
    expect(contractTypeFor("supplier_po", "contract")).toBe("Supply");
    expect(contractTypeFor(null, "purchase_order")).toBe("Supply");
    expect(contractTypeFor("subcontractor", "contract")).toBe("Subcontract");
  });
  it("continues the project's numbering", () => {
    expect(nextContractNumber(["AH2-001", "AH2-003", "AH2-002"], "Ashland")).toBe("AH2-004");
    expect(nextContractNumber([], "Cleveland AC Hotel")).toBe("CAH-001");
    expect(nextContractNumber([""], "Intech")).toBe("I-001");
  });
});

describe("finding what is already there", () => {
  it("matches the same vendor at the same amount, whatever the spelling", () => {
    const list = [c({})];
    expect(findContract(list, { vendor: "MOMENT CONSTRUCTION, LLC", amount: 13441755.58, fileName: "x.pdf", type: "contract" }).exact?.id).toBe("c1");
  });
  it("matches the same file even when the amount differs", () => {
    const list = [c({ file_name: "a.pdf" })];
    expect(findContract(list, { vendor: "Moment Construction", amount: 5, fileName: "a.pdf", type: "contract" }).exact?.id).toBe("c1");
  });
  it("reports a different contract with the same vendor instead of treating it as the same", () => {
    const found = findContract([c({})], { vendor: "Moment Construction", amount: 99, fileName: "b.pdf", type: "contract" });
    expect(found.exact).toBeNull();
    expect(found.sameVendor).toHaveLength(1);
  });
  it("finds the contract a change order belongs to", () => {
    const list = [c({}), c({ id: "c2", vendor_key: "hotelsigns", contract_number: "ITPS-002" })];
    expect(parentContract(list, { vendor: null, reference: "Agreement AH2-002 dated 2023" })?.id).toBe("c1");
    expect(parentContract(list, { vendor: "HotelSigns Inc", reference: null })?.id).toBe("c2");
    expect(parentContract([c({}), c({ id: "c3" })], { vendor: "Moment Construction", reference: null })).toBeNull();
  });
  it("numbers change orders after the highest one", () => {
    expect(nextCoNumber([])).toBe(1);
    expect(nextCoNumber([1, 4, 2])).toBe(5);
  });
});

describe("quotes on the bid tab", () => {
  const row = (over: Partial<QuoteRow>): QuoteRow => ({ id: "q1", vendor_name: "Katom", round_1_amount: 1000, round_2_amount: null, round_3_amount: null, round_4_amount: null, ...over });
  it("adds a new vendor as a new row", () => {
    expect(placeQuote([row({})], "RR Import", 500).action).toBe("new");
  });
  it("puts a revised quote in the next free round", () => {
    const r = placeQuote([row({})], "KATOM, Inc.", 900);
    expect(r).toMatchObject({ action: "round", round: 2 });
  });
  it("does not add the same amount twice", () => {
    expect(placeQuote([row({})], "Katom", 1000).action).toBe("dup");
  });
  it("stops when all four rounds are used", () => {
    expect(placeQuote([row({ round_2_amount: 2, round_3_amount: 3, round_4_amount: 4 })], "Katom", 900).action).toBe("full");
  });
});

describe("names", () => {
  it("drops company suffixes", () => {
    expect(nameKey("HotelSigns, Inc.")).toBe("hotelsigns");
  });
});

describe("owner change order packets", () => {
  it("treats a vendor CO inside a packet as backup", () => {
    expect(isBackupCo("Marriott Change order 71- Carrier CO 3-Carrier Tax.pdf")).toBe(true);
    expect(isBackupCo("Marriott Change order 69- Jp Electric CO 10--Added 480 Panel.pdf")).toBe(true);
    expect(isBackupCo("Marriott Change order 69- Added 480 Panel.pdf")).toBe(false);
    expect(isBackupCo("Marriott Change order 73- Lobby Sprinkler Lines Move.pdf")).toBe(false);
  });
});

describe("isBackupCo with short CO names", () => {
  it("treats 'Marriott CO 58- Venvidici CO 30-...' as a vendor backup", () => {
    expect(isBackupCo("Marriott CO 58- Venvidici CO 30-Historic Lobby vestibule HVAC unit.pdf")).toBe(true);
    expect(isBackupCo("Marriott CO 59- Expert CO 5-MIsc Carpentry Tickets.pdf")).toBe(true);
  });
  it("keeps the owner-level document", () => {
    expect(isBackupCo("Marriott CO 58- Historic Lobby vestibule HVAC unit.pdf")).toBe(false);
    expect(isBackupCo("Marriott CO 60- 3 compartment sink and grease trap.pdf")).toBe(false);
  });
});
