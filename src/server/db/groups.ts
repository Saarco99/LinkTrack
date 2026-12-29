/** Rows per statement: far below the 65,535 values one Postgres statement can hold. */
export const GROUP_SIZE = 500;

/** The items in groups that one statement can write, in the same order. */
export function inGroups<T>(items: readonly T[], size = GROUP_SIZE): T[][] {
  const groups: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    groups.push(items.slice(start, start + size));
  }
  return groups;
}
