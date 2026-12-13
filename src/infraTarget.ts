/** A compose service with `build: ./dir` jumps to that directory in the city; everything else jumps to its file. */
export function composeTarget(i: { kind: string; file: string; detail: string[] }, nodes?: Map<string, unknown>): string {
  const b = i.kind === "compose" ? i.detail.find((d) => d.startsWith("build "))?.slice(6).trim().replace(/^["']|["']$/g, "") : undefined;
  if (!b || b.startsWith("/") || /[{$]/.test(b)) return i.file;
  const base = i.file.includes("/") ? i.file.slice(0, i.file.lastIndexOf("/")) : "";
  const parts = (base ? `${base}/${b}` : b).split("/"), out: string[] = [];
  for (const p of parts) { if (p === "." || p === "") continue; if (p === "..") out.pop(); else out.push(p); }
  const dir = out.join("/");
  return dir && (!nodes || nodes.has(dir)) ? dir : i.file;
}
