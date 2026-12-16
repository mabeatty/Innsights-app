// Bundles a closed draw's invoice PDFs and their supporting documents into
// a single ZIP for handoff to the accounting team. Two document sources
// per invoice: the invoice's own PDF (invoices.pdf_url) and any files
// uploaded to invoice_documents (the "Supporting Documents" panel on the
// invoice detail dialog — lien waivers, backup, etc.).

import JSZip from "jszip";
import { supabase } from "@/integrations/supabase/client";
import { getDocumentUrl, listInvoiceDocuments } from "@/components/invoices/invoiceDocuments";
import type { DrawRecord } from "./DrawHistoryTab";
import { buildAiaWorkbook, type AiaLine } from "./aiaWorkbook";
import { lenderLines, vendorInvoiceNumber } from "./lenderLayout";
import { makeDivisionMatcher } from "./g702";

function safeName(s: string): string {
  return s.replace(/[^a-zA-Z0-9._ -]/g, "_").trim() || "Unnamed";
}

async function fetchAsBlob(url: string): Promise<Blob | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.blob();
  } catch {
    return null;
  }
}

// invoices.pdf_url is a signed URL stored once at upload time (30-day
// expiry) — a draw can easily get downloaded well after that. The storage
// path itself was never saved separately, so it has to be recovered from
// the URL string and re-signed fresh, rather than fetching the stored URL
// directly and risking a silent 403 on anything older than a month.
function extractStoragePath(pdfUrl: string): string | null {
  const match = pdfUrl.match(/\/object\/sign\/invoices\/([^?]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

async function freshInvoicePdfUrl(pdfUrl: string): Promise<string | null> {
  const path = extractStoragePath(pdfUrl);
  if (!path) return pdfUrl; // unrecognized format — fall back to the stored URL as-is
  const { data } = await supabase.storage.from("invoices").createSignedUrl(path, 60 * 60);
  return data?.signedUrl ?? null;
}

export interface DrawZipResult {
  fileName: string;
  aiaIncluded: boolean;
  waiverCount: number;
  unmatchedInvoiceCount: number;
  /** Waivers on the list that couldn't be fetched; -1 when the lien waivers couldn't be gathered at all. */
  missingWaiverCount: number;
  invoiceCount: number;
  missingPdfCount: number;
  supportingDocCount: number;
}

const endOfMonth = (monthStart: string) => {
  const [y, m] = monthStart.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const snapshotNumber = (g702: Record<string, unknown> | undefined, prefix: string) => {
  const key = Object.keys(g702 ?? {}).find((k) => k.startsWith(prefix));
  return key ? Number((g702 as any)[key]) || 0 : 0;
};

/** The G702/G703 workbook for a closed draw, rebuilt from the figures saved when it was closed and the transactions on it. */
async function buildClosedDrawAia(draw: DrawRecord, projectName: string, txns: any[]): Promise<Uint8Array | null> {
  const snap = draw.snapshot_json;
  if (!snap?.budgetRows?.length) return null;
  const [{ data: info }, { data: budget }, template] = await Promise.all([
    supabase.from("project_info").select("*").eq("project_id", draw.project_id).maybeSingle(),
    supabase.from("project_budget").select("division_number, g703_change_order").eq("project_id", draw.project_id),
    fetch("/templates/AIA_G702_703.xlsx"),
  ]);
  if (!template.ok) return null;
  const changeOrders = new Map((budget ?? []).map((b: any) => [b.division_number, Number(b.g703_change_order ?? 0)]));
  const lines: AiaLine[] = snap.budgetRows.map((r: any) => ({
    code: r.division_number, name: r.division_name, costType: r.cost_type,
    scheduled: Number(r.scheduled), changeOrder: changeOrders.get(r.division_number) ?? 0,
    previous: Number(r.previous), thisPeriod: Number(r.thisPeriod), materials: Number(r.materials), retainage: Number(r.retainage),
  }));
  const match = makeDivisionMatcher(snap.budgetRows);
  const ids = txns.map((t) => t.invoice_id).filter(Boolean) as string[];
  const numbers = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await supabase.from("invoices").select("id, invoice_number").in("id", ids.slice(i, i + 100));
    for (const inv of data ?? []) if (inv.invoice_number) numbers.set(inv.id, inv.invoice_number);
  }
  const i: any = info ?? {};
  return buildAiaWorkbook(await template.arrayBuffer(), {
    ownerName: i.owner_name || i.entity_name || "",
    projectName,
    applicationNo: String(draw.draw_number),
    periodTo: endOfMonth(draw.draw_month),
    contractorName: i.general_contractor ?? "",
    architectName: i.architect ?? "",
    contractDate: "",
    projectNumber: "",
    retainagePctWork: "10",
    retainagePctMaterials: "10",
    previousCertificates: snapshotNumber(snap.g702, "7."),
    netChangeOrders: snapshotNumber(snap.g702, "2."),
    lines: lenderLines(lines),
    invoices: txns.map((t) => ({
      vendor: t.payee, invoiceDate: t.date,
      item: match(t.division_number) ?? t.division_number,
      costType: t.description || t.transaction_type,
      amount: Number(t.amount), retainage: Number(t.retainage_amount),
      invoiceNumber: vendorInvoiceNumber(t, numbers),
    })),
  });
}

export async function downloadDrawZip(draw: DrawRecord, projectName: string): Promise<DrawZipResult> {
  // Every budget_transactions row belonging to this draw carries an
  // invoice_id (set when the invoice's line items were posted) — dedupe
  // down to the distinct invoices actually billed in this draw.
  const { data: txns, error: txnErr } = await supabase
    .from("budget_transactions")
    .select("*")
    .eq("draw_id", draw.id);
  if (txnErr) throw txnErr;

  const invoiceIds = [...new Set((txns ?? []).map((t: any) => t.invoice_id as string).filter(Boolean))];

  const { data: invoices, error: invErr } = await supabase
    .from("invoices")
    .select("id, vendor_name, invoice_number, pdf_url")
    .in("id", invoiceIds);
  if (invErr) throw invErr;

  const zip = new JSZip();
  let aiaIncluded = false;
  try {
    const aia = await buildClosedDrawAia(draw, projectName, txns ?? []);
    if (aia) {
      zip.file(safeName(`${projectName} - AIA G702-703 App ${draw.draw_number}`) + ".xlsx", aia);
      aiaIncluded = true;
    }
  } catch (e) {
    console.error("AIA workbook for closed draw failed", e);
  }
  if (invoiceIds.length === 0 && !aiaIncluded) {
    throw new Error("Nothing to zip: no invoices are linked to this draw and its AIA couldn't be built.");
  }
  let missingPdfCount = 0;
  let supportingDocCount = 0;
  // Lender layout: the AIA at the top, every invoice in one folder, every lien waiver in another.
  const invoiceFolder = zip.folder("Invoices")!;
  const taken = new Set<string>();
  const uniqueName = (name: string) => {
    let out = name;
    for (let n = 2; taken.has(out.toLowerCase()); n++) out = name.replace(/(\.[^.]*)?$/, ` (${n})$1`);
    taken.add(out.toLowerCase());
    return out;
  };

  for (const inv of invoices ?? []) {
    const label = safeName(`${inv.vendor_name || "Vendor"}${inv.invoice_number ? ` - ${inv.invoice_number}` : ""}`);

    if (inv.pdf_url) {
      const freshUrl = await freshInvoicePdfUrl(inv.pdf_url);
      const blob = freshUrl ? await fetchAsBlob(freshUrl) : null;
      if (blob) {
        invoiceFolder.file(uniqueName(`${label}.pdf`), blob);
      } else {
        missingPdfCount++;
      }
    } else {
      missingPdfCount++;
    }

    const docs = await listInvoiceDocuments(inv.id);
    for (const doc of docs) {
      const url = await getDocumentUrl(doc.storage_path);
      if (!url) continue;
      const blob = await fetchAsBlob(url);
      if (!blob) continue;
      invoiceFolder.file(uniqueName(safeName(`${label} - ${doc.file_name}`)), blob);
      supportingDocCount++;
    }
  }

  // The package emailed to the lender for this draw is the best source for older draws whose invoices were never
  // attached in Innsights: take its invoice and waiver PDFs as sent.
  const waiverFolder = zip.folder("Lien Waivers")!;
  const waiverNames = new Set<string>();
  let bankFiles = 0;
  try {
    const { data: bank } = await supabase.functions.invoke("draw-package-waivers", {
      body: { project_id: draw.project_id, draw_number: draw.draw_number, kind: "bank" },
    });
    for (const f of bank?.files ?? []) {
      const blob = await fetchAsBlob(f.url);
      if (!blob) continue;
      if (f.folder === "Lien Waivers") { waiverFolder.file(f.name, blob); waiverNames.add(f.name.toLowerCase()); }
      else invoiceFolder.file(uniqueName(f.name), blob);
      bankFiles++;
    }
  } catch (e) {
    console.error("Bank package for closed draw failed", e);
  }

  // Invoices that were never attached in Innsights (older draws were imported from the lender spreadsheet):
  // the server finds each one in Drive by vendor name and amount.
  let driveInvoiceCount = 0;
  let unmatchedInvoices: string[] = [];
  if (bankFiles - waiverNames.size === 0) try {
    const { data: found, error: findErr } = await supabase.functions.invoke("draw-package-waivers", {
      body: { project_id: draw.project_id, draw_number: draw.draw_number, kind: "invoices" },
    });
    if (findErr || found?.error) throw findErr ?? new Error(found.error);
    for (const f of found?.files ?? []) {
      const blob = await fetchAsBlob(f.url);
      if (blob) { invoiceFolder.file(uniqueName(f.name), blob); driveInvoiceCount++; } else unmatchedInvoices.push(String(f.claimant ?? f.name));
    }
    unmatchedInvoices = [...unmatchedInvoices, ...(found?.missing ?? [])];
  } catch (e) {
    console.error("Drive invoices for closed draw failed", e);
  }

  // Lien waivers recorded on this draw's waiver list. They live in Drive and mailboxes, so the server copies them out.
  let waiverCount = 0;
  let missingWaiverCount = 0;
  try {
    const { data: waivers, error: waiverErr } = await supabase.functions.invoke("draw-package-waivers", {
      body: { project_id: draw.project_id, draw_number: draw.draw_number },
    });
    if (waiverErr || waivers?.error) throw waiverErr ?? new Error(waivers.error);
    for (const f of waivers?.files ?? []) {
      if (waiverNames.has(String(f.name).toLowerCase())) continue; // already taken from the bank package
      const blob = await fetchAsBlob(f.url);
      if (blob) { waiverFolder.file(f.name, blob); waiverCount++; } else missingWaiverCount++;
    }
    missingWaiverCount += (waivers?.missing ?? []).length;
  } catch (e) {
    console.error("Lien waivers for closed draw failed", e);
    missingWaiverCount = -1; // couldn't ask at all
  }

  // Tell the lender (and us) what the package doesn't hold, instead of leaving them to guess.
  if (unmatchedInvoices.length > 0 || missingWaiverCount !== 0) {
    const lines = [`Draw ${draw.draw_number} - items not in this package`, ""];
    if (unmatchedInvoices.length > 0) {
      lines.push("Transactions with no invoice PDF found (not attached in Innsights, no Drive file matching vendor and amount):");
      for (const u of unmatchedInvoices) lines.push(`  ${u}`);
      lines.push("");
    }
    if (missingWaiverCount > 0) lines.push(`${missingWaiverCount} lien waiver(s) on the draw's list could not be fetched.`);
    if (missingWaiverCount === -1) lines.push("Lien waivers could not be gathered.");
    zip.file("Missing Documents.txt", lines.join("\n"));
  }

  const monthLabel = draw.draw_month ? draw.draw_month.slice(0, 7) : "unknown-month";
  const fileName = safeName(`${projectName} - Draw ${draw.draw_number} (${monthLabel})`) + ".zip";
  const blob = await zip.generateAsync({ type: "blob" });

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);

  return { fileName, aiaIncluded, waiverCount: waiverCount + [...waiverNames].length, missingWaiverCount, invoiceCount: (invoices?.length ?? 0) + driveInvoiceCount + (bankFiles - waiverNames.size), unmatchedInvoiceCount: unmatchedInvoices.length, missingPdfCount, supportingDocCount };
}
