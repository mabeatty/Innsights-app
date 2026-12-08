// The database returns at most 1,000 rows per request, silently. Anything that
// totals a project's transactions has to read every page.
const PAGE_SIZE = 1000;

type Page = { data: any[] | null; error: any };

/** `query` must build a fresh request each call, ordered by something unique. */
export async function fetchAllRows<T = any>(
  query: () => { range: (from: number, to: number) => PromiseLike<Page> },
): Promise<{ data: T[] | null; error: any }> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await query().range(from, from + PAGE_SIZE - 1);
    if (error) return { data: null, error };
    rows.push(...((data ?? []) as T[]));
    if ((data?.length ?? 0) < PAGE_SIZE) return { data: rows, error: null };
  }
}
