// A waiver still owed from an earlier draw is carried onto the open draw with a note naming that draw.
// When the signed waiver finally arrives, these helpers find the carried row so it can be cleared.
export const OUTSTANDING = new Set(["missing", "issue"]);

export const carriedDraw = (note: string | null | undefined): number | null => {
  const m = /^Still outstanding from draw (\d+)/.exec(note ?? "");
  return m ? Number(m[1]) : null;
};

export function findCarried<T extends { vendor: string; prior_status: string; prior_note: string | null }>(
  rows: T[], covers: number, sameVendor: (vendor: string) => boolean,
): T | null {
  return rows.find((r) => OUTSTANDING.has(r.prior_status) && carriedDraw(r.prior_note) === covers && sameVendor(r.vendor)) ?? null;
}
