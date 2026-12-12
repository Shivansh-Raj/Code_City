/** Squarified treemap (Bruls et al.), deterministic: callers sort children; ties are broken by id. */
export interface Rect { x: number; z: number; w: number; d: number }
export interface Item<T> { weight: number; id: string; data: T }

export function squarify<T>(items: Item<T>[], rect: Rect): { item: Item<T>; rect: Rect }[] {
  const sorted = items.filter((i) => i.weight > 0).sort((a, b) => b.weight - a.weight || (a.id < b.id ? -1 : 1));
  const total = sorted.reduce((s, i) => s + i.weight, 0);
  const out: { item: Item<T>; rect: Rect }[] = [];
  if (!sorted.length || rect.w <= 0 || rect.d <= 0) return out;
  const scale = (rect.w * rect.d) / total; // area per weight
  let r = { ...rect };
  let row: Item<T>[] = [];
  const worst = (rowItems: Item<T>[], side: number) => {
    const s = rowItems.reduce((a, i) => a + i.weight * scale, 0);
    let mx = 0, mn = Infinity;
    for (const i of rowItems) { const a = i.weight * scale; mx = Math.max(mx, a); mn = Math.min(mn, a); }
    return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
  };
  const flush = () => {
    if (!row.length) return;
    const s = row.reduce((a, i) => a + i.weight * scale, 0);
    if (r.w >= r.d) { // lay row as a vertical strip on the left
      const sw = s / r.d; let z = r.z;
      for (const i of row) { const h = (i.weight * scale) / sw; out.push({ item: i, rect: { x: r.x, z, w: sw, d: h } }); z += h; }
      r = { x: r.x + sw, z: r.z, w: r.w - sw, d: r.d };
    } else { // horizontal strip on top
      const sh = s / r.w; let x = r.x;
      for (const i of row) { const w = (i.weight * scale) / sh; out.push({ item: i, rect: { x, z: r.z, w, d: sh } }); x += w; }
      r = { x: r.x, z: r.z + sh, w: r.w, d: r.d - sh };
    }
    row = [];
  };
  for (const it of sorted) {
    const side = Math.min(r.w, r.d);
    if (!row.length || worst([...row, it], side) <= worst(row, side)) row.push(it);
    else { flush(); row.push(it); }
  }
  flush();
  return out;
}
