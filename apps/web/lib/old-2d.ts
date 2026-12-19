/**
 * Where an old 2D address leads now that the 2D view is gone: the same world,
 * keeping the year and the lineage the link pointed at.
 */
export function from2D(base: string, query: Record<string, string | string[] | undefined>): string {
  const kept = new URLSearchParams();
  for (const name of ["year", "lineage", "panel"]) {
    const value = query[name];
    if (typeof value === "string" && value) kept.set(name, value);
  }
  const text = kept.toString();
  return text ? `${base}?${text}` : base;
}
