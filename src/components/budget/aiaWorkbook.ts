// Fills the AIA G702/G703 template in the browser. The 703 and Detail sheets are
// rebuilt from the project's own budget, so every budget line gets a row and the
// totals cover every invoice. The 702 form itself is left as designed.
import JSZip from "jszip";
import { lenderCode } from "./lenderLayout";

export interface AiaLine {
  code: string;
  name: string;
  costType: string;
  scheduled: number;
  /** G703 Change Order column; the line's % and balance run off the revised value. */
  changeOrder?: number;
  /** Billed on earlier draws. */
  previous: number;
  thisPeriod: number;
  materials: number;
  /** Retainage held to date, earlier draws included. */
  retainage: number;
}

export interface AiaInvoice {
  vendor: string;
  invoiceNumber: string;
  invoiceDate: string;
  item: string;
  costType: string;
  amount: number;
  retainage: number;
}

export interface AiaWorkbookData {
  ownerName: string;
  projectName: string;
  applicationNo: string;
  periodTo: string;
  contractorName: string;
  architectName: string;
  contractDate: string;
  projectNumber: string;
  retainagePctWork: string;
  retainagePctMaterials: string;
  previousCertificates: number;
  netChangeOrders: number;
  lines: AiaLine[];
  invoices: AiaInvoice[];
}

const cents = (v: number) => Math.round(v * 100) / 100 || 0;
const sum = <T>(xs: T[], f: (x: T) => number) => cents(xs.reduce((s, x) => s + f(x), 0));

const escapeXml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/* ── Cell and row XML ── */

const text = (ref: string, style: number | string, value: string) =>
  `<c r="${ref}" s="${style}" t="inlineStr"><is><t>${escapeXml(value)}</t></is></c>`;
const num = (ref: string, style: number | string, value: number) => `<c r="${ref}" s="${style}"><v>${cents(value)}</v></c>`;
const formula = (ref: string, style: number | string, f: string, cached: number) =>
  `<c r="${ref}" s="${style}"><f>${escapeXml(f)}</f><v>${Number.isFinite(cached) ? cached : 0}</v></c>`;
const blank = (ref: string, style: number | string) => `<c r="${ref}" s="${style}"/>`;
const row = (r: number, cells: string, height?: number) =>
  `<row r="${r}"${height ? ` ht="${height}" customHeight="1"` : ""}>${cells}</row>`;

function templateRow(sheet: string, r: number): string {
  const m = sheet.match(new RegExp(`<row r="${r}"[^>]*?(?:/>|>[\\s\\S]*?</row>)`));
  if (!m) throw new Error(`The AIA template has no row ${r}`);
  return m[0];
}
const moveRow = (xml: string, from: number, to: number) =>
  xml.replace(new RegExp(`r="([A-Z]*)${from}"`, "g"), `r="$1${to}"`);

const isHard = (l: AiaLine) =>
  l.costType ? l.costType.toLowerCase() === "hard" : (parseFloat(l.code) || 0) < 60;

/* ── 703 ── */

type Totals = { c: number; co: number; d: number; e: number; f: number; j: number };
const totalsOf = (lines: AiaLine[]): Totals => ({
  c: sum(lines, (l) => l.scheduled),
  co: sum(lines, (l) => l.changeOrder ?? 0),
  d: sum(lines, (l) => l.previous),
  e: sum(lines, (l) => l.thisPeriod),
  f: sum(lines, (l) => l.materials),
  j: sum(lines, (l) => l.retainage),
});

// Columns: C scheduled, D change order, E revised, F previous, G this period,
// H materials, I total, J %, K balance, L retainage. The lender's subtotals
// measure % and balance against column C, while each line uses column E.
function totalRow(r: number, label: string, parts: (col: string) => string, t: Totals): string {
  const total = cents(t.d + t.e + t.f);
  return row(
    r,
    blank(`A${r}`, 61) +
      text(`B${r}`, 49, label) +
      formula(`C${r}`, 62, parts("C"), t.c) +
      formula(`D${r}`, 62, parts("D"), t.co) +
      formula(`E${r}`, 62, parts("E"), cents(t.c + t.co)) +
      formula(`F${r}`, 62, parts("F"), t.d) +
      formula(`G${r}`, 62, parts("G"), t.e) +
      formula(`H${r}`, 62, parts("H"), t.f) +
      formula(`I${r}`, 62, parts("I"), total) +
      formula(`J${r}`, 64, `IFERROR(I${r}/C${r},0)`, t.c ? total / t.c : 0) +
      formula(`K${r}`, 62, `C${r}-I${r}`, cents(t.c - total)) +
      formula(`L${r}`, 62, parts("L"), t.j),
    15.75,
  );
}

// The template has no Change Order or Revised columns: move D onward two to the
// right and put them in the gap.
const shiftColumn = (col: string) => (col >= "D" ? String.fromCharCode(col.charCodeAt(0) + 2) : col);
const shiftRefs = (xml: string) =>
  xml.replace(/\b(r|ref|sqref)="([^"]+)"/g, (_, attr, refs: string) =>
    `${attr}="${refs.replace(/([A-Z])(\d+)/g, (_m, col, n) => shiftColumn(col) + n)}"`);

function addChangeOrderHeadings(headRows: string): string {
  const styleOf = (r: number) => headRows.match(new RegExp(`<c r="C${r}"[^>]*?\\ss="(\\d+)"`))?.[1] ?? "0";
  const headings: Record<number, [string, string] | null> = {
    7: null, 8: ["CHANGE ORDER", "REVISED SCHEDULED VALUE"], 9: null,
  };
  let xml = shiftRefs(headRows);
  for (const [key, labels] of Object.entries(headings)) {
    const r = Number(key);
    const cells = labels
      ? text(`D${r}`, styleOf(r), labels[0]) + text(`E${r}`, styleOf(r), labels[1])
      : blank(`D${r}`, styleOf(r)) + blank(`E${r}`, styleOf(r));
    xml = xml.replace(new RegExp(`(<c r="C${r}"[^>]*?(?:/>|>[\\s\\S]*?</c>))`), (m) => m + cells);
  }
  return xml;
}

function widenColumns(cols: string): string {
  const widths: [number, string][] = [];
  for (const m of cols.matchAll(/<col [^>]*\/>/g)) {
    const min = Number(m[0].match(/min="(\d+)"/)![1]);
    const max = Math.min(Number(m[0].match(/max="(\d+)"/)![1]), 30);
    for (let c = min; c <= max; c++) widths.push([c >= 4 ? c + 2 : c, m[0]]);
  }
  const third = widths.find(([c]) => c === 3)?.[1];
  if (third) widths.push([4, third], [5, third]);
  widths.sort((a, b) => a[0] - b[0]);
  return `<cols>${widths.map(([c, tag]) => tag.replace(/min="\d+"/, `min="${c}"`).replace(/max="\d+"/, `max="${c}"`)).join("")}</cols>`;
}

function build703(sheet: string, lines: AiaLine[], detailLast: number, header: Record<string, string>) {
  const head = addChangeOrderHeadings(Array.from({ length: 9 }, (_, i) => templateRow(sheet, i + 1)).join(""));
  const rows: string[] = [];
  let r = 10;
  let headXml = head;
  for (const [ref, value] of Object.entries(header)) headXml = setCell(headXml, ref, (s) => text(ref, s, value));

  const section = (headerRow: number, label: string, items: AiaLine[]) => {
    rows.push(shiftRefs(moveRow(templateRow(sheet, headerRow), headerRow, r)));
    r += 2;
    const first = r;
    for (const l of items) {
      const total = cents(l.previous + l.thisPeriod + l.materials);
      const change = l.changeOrder ?? 0;
      const revised = cents(l.scheduled + change);
      const sumDetail = `SUMPRODUCT((Detail!$E$3:$E$${detailLast}=A${r})*Detail!$G$3:$G$${detailLast})`;
      rows.push(
        row(
          r,
          text(`A${r}`, 29, lenderCode(l.code)) +
            text(`B${r}`, 44, l.name) +
            num(`C${r}`, 31, l.scheduled) +
            (change ? num(`D${r}`, 31, change) : blank(`D${r}`, 31)) +
            formula(`E${r}`, 31, `C${r}+D${r}`, revised) +
            num(`F${r}`, 31, l.previous) +
            formula(`G${r}`, 31, sumDetail, cents(l.thisPeriod)) +
            num(`H${r}`, 31, l.materials) +
            formula(`I${r}`, 31, `SUM(F${r}:H${r})`, total) +
            formula(`J${r}`, 45, `IFERROR(I${r}/E${r},0)`, revised ? total / revised : 0) +
            formula(`K${r}`, 31, `E${r}-I${r}`, cents(revised - total)) +
            num(`L${r}`, 46, l.retainage),
          15.75,
        ),
      );
      r += 1;
    }
    const last = Math.max(first, r - 1);
    r += 1;
    const subtotal = r;
    rows.push(totalRow(r, label, (col) => `SUM(${col}${first}:${col}${last})`, totalsOf(items)));
    r += 2;
    return subtotal;
  };

  const hard = section(10, "HARD COSTS SUBTOTAL", lines.filter(isHard));
  const soft = section(39, "SOFT COSTS SUBTOTAL", lines.filter((l) => !isHard(l)));
  const total = r;
  rows.push(totalRow(r, "TOTAL COSTS", (col) => `${col}${hard}+${col}${soft}`, totalsOf(lines)));

  const xml = sheet
    .replace(/<sheetData>[\s\S]*<\/sheetData>/, () => `<sheetData>${headXml}${rows.join("")}</sheetData>`)
    .replace(/<cols>[\s\S]*?<\/cols>/, widenColumns)
    .replace(/<mergeCells[\s\S]*?<\/mergeCells>/, (m) => {
      const merged = shiftRefs(m).replace("</mergeCells>", '<mergeCell ref="D8:D9"/><mergeCell ref="E8:E9"/></mergeCells>');
      return merged.replace(/count="\d+"/, `count="${merged.match(/<mergeCell /g)!.length}"`);
    })
    .replace(/<sortState[\s\S]*?<\/sortState>/, "")
    .replace(/<conditionalFormatting[\s\S]*<\/conditionalFormatting>/, () =>
      `<conditionalFormatting sqref="K12:K${total}"><cfRule type="cellIs" dxfId="0" priority="1" operator="lessThan"><formula>0</formula></cfRule></conditionalFormatting>`)
    .replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:M${total}"/>`)
    // Let a long budget run onto further pages instead of shrinking to one.
    .replace(/<pageSetup /, `<pageSetup fitToHeight="0" `);

  return { xml, total };
}

/* ── Detail ── */

function buildDetail(sheet: string, applicationNo: string, invoices: AiaInvoice[]) {
  const head = [1, 2].map((r) => templateRow(sheet, r)).join("");
  const last = 2 + Math.max(invoices.length, 30);
  const rows: string[] = [];
  for (let r = 3; r <= last; r++) {
    const i = invoices[r - 3];
    rows.push(
      row(
        r,
        i
          ? text(`A${r}`, 72, i.vendor) +
              text(`B${r}`, 71, i.invoiceNumber) +
              text(`C${r}`, 78, i.invoiceDate) +
              text(`D${r}`, 73, applicationNo) +
              text(`E${r}`, 76, lenderCode(i.item)) +
              text(`F${r}`, 72, i.costType) +
              num(`G${r}`, 74, i.amount) +
              num(`H${r}`, 75, i.retainage) +
              formula(`I${r}`, 75, `G${r}-H${r}`, cents(i.amount - i.retainage)) +
              blank(`J${r}`, 76) + blank(`K${r}`, 92) + blank(`L${r}`, 81)
          : "ABCDEFGHIJKL"
              .split("")
              .map((col, k) => blank(`${col}${r}`, [72, 71, 78, 73, 76, 72, 74, 75, 75, 76, 92, 81][k]))
              .join(""),
      ),
    );
  }
  const t = last + 1;
  const amount = sum(invoices, (i) => i.amount);
  const retainage = sum(invoices, (i) => i.retainage);
  rows.push(
    row(
      t,
      text(`F${t}`, 80, "TOTAL") +
        formula(`G${t}`, 79, `SUBTOTAL(109,G3:G${last})`, amount) +
        formula(`H${t}`, 79, `SUBTOTAL(109,H3:H${last})`, retainage) +
        formula(`I${t}`, 79, `SUBTOTAL(109,I3:I${last})`, cents(amount - retainage)),
    ),
  );

  const xml = sheet
    .replace(/<sheetData>[\s\S]*<\/sheetData>/, () => `<sheetData>${head}${rows.join("")}</sheetData>`)
    // The template ships filtered to draw "01", which would hide these rows.
    .replace(/<sheetPr filterMode="1">/, "<sheetPr>")
    .replace(/<autoFilter[\s\S]*?<\/autoFilter>/, `<autoFilter ref="A2:L${last}"/>`)
    .replace(/<sortState[\s\S]*?<\/sortState>/, "")
    .replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:L${t}"/>`);

  return { xml, last };
}

/* ── 702 ── */

function setCell(sheet: string, ref: string, cell: (style: string) => string): string {
  const pattern = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`);
  const m = sheet.match(pattern);
  if (!m) throw new Error(`The AIA template has no cell ${ref}`);
  const style = m[1].match(/\ss="(\d+)"/)?.[1] ?? "0";
  return sheet.replace(pattern, () => cell(style));
}

function build702(sheet: string, data: AiaWorkbookData, total: number, t: Totals) {
  let xml = sheet;
  const put = (ref: string, value: string) => { xml = setCell(xml, ref, (s) => text(ref, s, value)); };
  put("D3", data.ownerName);
  put("K3", data.projectName);
  put("K5", data.periodTo);
  put("D7", data.contractorName);
  put("K7", data.architectName);
  put("U7", data.contractDate);
  put("U8", data.projectNumber);
  put("B23", `${data.retainagePctWork || 0}%`);
  put("B25", `${data.retainagePctMaterials || 0}%`);
  xml = setCell(xml, "U3", (s) => num("U3", s, Number(data.applicationNo) || 0));

  const changeOrders = cents(data.netChangeOrders);
  const completed = cents(t.d + t.e + t.f);
  const earned = cents(completed - t.j);
  const previous = cents(data.previousCertificates);
  const write = (ref: string, f: string, cached: number) => { xml = setCell(xml, ref, (s) => formula(ref, s, f, cached)); };

  write("J18", `'703'!C${total}-J19`, cents(t.c - changeOrders));
  xml = setCell(xml, "J19", (s) => num("J19", s, changeOrders));
  write("J20", "SUM(J18:K19)", t.c);
  write("J21", `'703'!I${total}`, completed);
  write("J27", `'703'!L${total}`, t.j);
  write("J29", "J21-J27", earned);
  xml = setCell(xml, "J31", (s) => num("J31", s, previous));
  write("J33", "J29-J31", cents(earned - previous));
  write("I35", "J20-J29", cents(t.c - earned));
  return xml;
}

/* ── Workbook ── */

export async function buildAiaWorkbook(template: ArrayBuffer | Uint8Array, data: AiaWorkbookData): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(template);
  const read = async (path: string) => {
    const file = zip.file(path);
    if (!file) throw new Error(`The AIA template is missing ${path}`);
    return file.async("string");
  };

  const detail = buildDetail(await read("xl/worksheets/sheet3.xml"), data.applicationNo, data.invoices);
  const g703 = build703(await read("xl/worksheets/sheet2.xml"), data.lines, detail.last, {
    K3: data.applicationNo, K5: data.periodTo, K6: data.projectNumber,
  });
  const g702 = build702(await read("xl/worksheets/sheet1.xml"), data, g703.total, totalsOf(data.lines));

  zip.file("xl/worksheets/sheet1.xml", g702);
  zip.file("xl/worksheets/sheet2.xml", g703.xml);
  zip.file("xl/worksheets/sheet3.xml", detail.xml);

  // Formulas moved, so drop Excel's cached calculation order and recalculate on open.
  zip.remove("xl/calcChain.xml");
  const strip = async (path: string, pattern: RegExp) => zip.file(path, (await read(path)).replace(pattern, ""));
  await strip("[Content_Types].xml", /<Override[^>]*calcChain[^>]*\/>/);
  await strip("xl/_rels/workbook.xml.rels", /<Relationship [^>]*calcChain[^>]*\/>/);

  const workbook = (await read("xl/workbook.xml"))
    .replace(/<definedNames>[\s\S]*<\/definedNames>/,
      `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="2" hidden="1">Detail!$A$2:$L$${detail.last}</definedName>` +
      `<definedName name="_xlnm.Print_Titles" localSheetId="1">'703'!$7:$9</definedName></definedNames>`)
    .replace(/<calcPr[^>]*\/>/, `<calcPr calcId="191029" fullCalcOnLoad="1"/>`);
  zip.file("xl/workbook.xml", workbook);

  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
