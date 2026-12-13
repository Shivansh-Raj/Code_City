/** License counts over declared packages that carry license data (from lockfiles only), with copyleft families listed for review. */
export function summarizeLicenses(declared: { name: string; license?: string }[]): { counts: [string, number][]; copyleft: { name: string; license: string }[]; unknown: number } {
  const counts = new Map<string, number>(); const copyleft: { name: string; license: string }[] = []; let unknown = 0;
  for (const d of declared) {
    if (!d.license) { unknown++; continue; }
    counts.set(d.license, (counts.get(d.license) ?? 0) + 1);
    if (/\b(A?GPL|LGPL|MPL|EUPL|CC-BY-SA|SSPL)/i.test(d.license)) copyleft.push({ name: d.name, license: d.license });
  }
  return { counts: [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)), copyleft, unknown };
}
