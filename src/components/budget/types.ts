// Division numbers aren't stored zero-padded ("1", "2", ... "10", "11",
// with decimal/letter suffixes like "14.1", "1b", "72c") — a plain string
// sort (localeCompare, or a raw SQL ORDER BY on a text column) puts "10"
// right after "1" and before "2", which is exactly the "bizarrely
// organized" G703 ordering found on Cleveland (2026-09-21). Every place
// that orders division rows must re-sort client-side with this after
// fetching, regardless of what any DB-level .order() clause did.
export function naturalDivisionSort(a: string, b: string): number {
  const leadingInt = (s: string) => {
    const m = s.match(/^(\d+)/);
    return m ? parseInt(m[1], 10) : Number.POSITIVE_INFINITY;
  };
  const na = leadingInt(a);
  const nb = leadingInt(b);
  if (na !== nb) return na - nb;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

export interface BudgetRow {
  id: string;
  division_number: string;
  division_name: string;
  cost_type: string;
  scheduled_value: number;
  /** G703 Change Order column. Revises the line on the G703 only, not the G702 contract sum. */
  g703_change_order?: number;
  notes: string | null;
}

export type RetainageMode = "default" | "custom" | "exempt";

export type ContractType = "Prime" | "Subcontract" | "Owner-Direct" | "Supply";

export type ContractStatus = "Draft" | "Active" | "Closed";

export interface Contract {
  id: string;
  org_id: string;
  project_id: string;
  vendor_id: string | null;
  parent_contract_id: string | null;
  contract_type: ContractType;
  contract_number: string;
  scope_summary: string;
  original_amount: number;
  default_retainage_percent: number;
  payment_terms_days: number | null;
  executed_date: string | null;
  status: ContractStatus;
  notes: string | null;
  document_url: string | null;
  document_name: string | null;
  document_path: string | null;
  source?: "email" | "drive" | null;
  created_at: string;
  updated_at: string;
}

export const CONTRACT_TYPES: ContractType[] = ["Prime", "Subcontract", "Owner-Direct", "Supply"];

export const CONTRACT_STATUSES: ContractStatus[] = ["Draft", "Active", "Closed"];

export const RETAINAGE_MODES: RetainageMode[] = ["default", "custom", "exempt"];

export interface BudgetTransaction {
  id: string;
  project_id: string;
  contract_id: string | null;
  transaction_type: string;
  transaction_number: number;
  date: string;
  payee: string;
  division_number: string;
  division_name: string;
  description: string;
  amount: number;
  retainage_percent: number;
  retainage_amount: number;
  retainage_mode: RetainageMode;
  deferred_amount?: number;
  net_amount: number;
  status: string;
  notes: string | null;
  document_url: string | null;
  draw_id: string | null;
  exclude_from_draw?: boolean; // held out of the draw being built; rolls to the next draw (only while draw_id is null)
  invoice_id: string | null;
  created_at: string;
  updated_at: string;
}

export const TRANSACTION_TYPES = [
  "Contractor Pay Application",
  "Vendor Invoice",
  "Change Order",
  "Owner Draw",
] as const;

export const TRANSACTION_STATUSES = ["Pending", "Approved", "Paid", "Deferred"] as const;

export const HARD_DIVISIONS = [
  { number: "01", name: "General Requirements" },
  { number: "02", name: "Existing Conditions" },
  { number: "03", name: "Concrete" },
  { number: "04", name: "Masonry" },
  { number: "05", name: "Metals" },
  { number: "06", name: "Wood, Plastics & Composites" },
  { number: "07", name: "Thermal & Moisture Protection" },
  { number: "08", name: "Openings" },
  { number: "09", name: "Finishes" },
  { number: "10", name: "Specialties" },
  { number: "11", name: "Equipment" },
  { number: "12", name: "Furnishings" },
  { number: "13", name: "Special Construction" },
  { number: "14", name: "Conveying Equipment" },
  { number: "21", name: "Fire Suppression" },
  { number: "22", name: "Plumbing" },
  { number: "23", name: "HVAC" },
  { number: "26", name: "Electrical" },
  { number: "27", name: "Communications" },
  { number: "28", name: "Electronic Safety & Security" },
  { number: "31", name: "Earthwork" },
  { number: "32", name: "Exterior Improvements" },
  { number: "33", name: "Utilities" },
  { number: "HC", name: "Hard Cost Contingency" },
];

export const SOFT_DIVISIONS = [
  { number: "60", name: "Land Costs" },
  { number: "61", name: "Development Services & Fees" },
  { number: "62", name: "Architectural & Design Fees" },
  { number: "63", name: "Civil Engineering" },
  { number: "64", name: "Preconstruction Services" },
  { number: "65", name: "Permit Fees & Licenses" },
  { number: "66", name: "Finance & Closing Fees" },
  { number: "67", name: "Franchise Fees" },
  { number: "68", name: "Real Estate Taxes" },
  { number: "69", name: "Interest Expense" },
  { number: "70", name: "Contingency" },
  { number: "71", name: "Construction Management Fees" },
  { number: "72", name: "FF&E & Supplies" },
  { number: "73", name: "Builder's Risk & Liability Insurance" },
  { number: "74", name: "Legal Fees" },
  { number: "75", name: "Pre-Opening" },
  { number: "76", name: "Consultants" },
  { number: "77", name: "IT" },
  { number: "78", name: "OS&E" },
  { number: "79", name: "Working Capital" },
  { number: "80", name: "Miscellaneous" },
];

export const ALL_DIVISIONS = [
  ...HARD_DIVISIONS.map((d) => ({ ...d, cost_type: "hard" as const })),
  ...SOFT_DIVISIONS.map((d) => ({ ...d, cost_type: "soft" as const })),
];

export const fmt = (v: number) =>
  (typeof v !== "number" || Number.isNaN(v) ? 0 : v).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });

export const fmtDecimal = (v: number) =>
  (typeof v !== "number" || Number.isNaN(v) ? 0 : v).toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
