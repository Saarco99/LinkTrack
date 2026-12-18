/** Which part of a long list one page shows. `from` and `to` count from 1, for people. */
export interface PageWindow {
  page: number;
  pageCount: number;
  offset: number;
  from: number;
  to: number;
  total: number;
}

/** The window for `page`, or for the nearest page that exists. */
export function pageWindow(total: number, page: number, size: number): PageWindow {
  const pageCount = Math.max(1, Math.ceil(total / size));
  const wanted = Number.isInteger(page) ? page : 1;
  const current = Math.min(pageCount, Math.max(1, wanted));
  const offset = (current - 1) * size;
  return {
    page: current,
    pageCount,
    offset,
    from: total === 0 ? 0 : offset + 1,
    to: Math.min(total, offset + size),
    total,
  };
}
