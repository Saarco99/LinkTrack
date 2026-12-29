/** The value of an address parameter; the first when it is there more than once. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** The address of one page of a list, without the parts that are empty and without "page 1". */
export function listAddress(
  path: string,
  { page, ...filters }: { page: number } & Record<string, string | number>,
): string {
  const search = new URLSearchParams();
  for (const [name, value] of Object.entries(filters)) if (value) search.set(name, String(value));
  if (page > 1) search.set("page", String(page));
  return search.size > 0 ? `${path}?${search}` : path;
}
