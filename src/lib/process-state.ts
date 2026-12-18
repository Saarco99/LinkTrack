/**
 * State shared by the whole server process. Next.js may load a module once per
 * route bundle, so a plain module variable would give each bundle its own copy
 * and a limit of two runs would become two per route.
 */
export function processState<T>(name: string, create: () => T): T {
  const store = globalThis as unknown as Record<symbol, unknown>;
  const key = Symbol.for(`linktrack.${name}`);
  store[key] ??= create();
  return store[key] as T;
}
