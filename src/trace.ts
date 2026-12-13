import type { CallKind, Entry, TraceData } from "./analyzer/calls.js";

/** One step of a request trace: `from` calls `to` at fromFile:line. Built only from recorded call sites; nothing is invented. */
export interface Hop {
  i: number;
  depth: number;
  from: string; // function id (or `<file>#<module>`)
  to: string | null; // callee function id; null for external and unknown hops
  ext?: string; // external node id
  kind: CallKind;
  name: string;
  line: number;
  fromFile: string;
  toFile?: string;
  why: string;
  repeat?: boolean; // the callee was already expanded earlier in this trace; shown but not walked again
  path: string[]; // function names from the entry to `from` (breadcrumb)
}
export interface Expanded { hops: Hop[]; capped: boolean; functions: number; files: number }

export const MAX_DEPTH = 10;
export const MAX_HOPS = 150;
export const fileOf = (id: string) => id.slice(0, id.indexOf("#"));
export const nameOf = (id: string) => id.slice(id.indexOf("#") + 1).replace("<module>", "(module level)");

/** Depth-first walk of the static call graph from an entry point, in source order. Exact and inferred calls are followed; unknown and external ones end the branch. */
export function expandTrace(t: TraceData, entry: Entry, maxHops = MAX_HOPS): Expanded {
  const hops: Hop[] = [];
  const expanded = new Set<string>();
  const files = new Set<string>();
  let capped = false;
  const visit = (scope: string, depth: number, path: string[], fromLine?: number) => {
    expanded.add(scope); files.add(fileOf(scope));
    for (const c of t.calls[scope] ?? []) {
      if (fromLine !== undefined && c.line < fromLine) continue;
      if (hops.length >= maxHops) { capped = true; return; }
      const follow = (c.kind === "exact" || c.kind === "inferred") && !!c.to;
      const repeat = follow && expanded.has(c.to!);
      hops.push({ i: hops.length, depth, from: scope, to: c.to ?? null, ext: c.ext, kind: c.kind, name: c.name, line: c.line, fromFile: fileOf(scope), toFile: c.to ? fileOf(c.to) : undefined, why: c.why, repeat: repeat || undefined, path });
      if (follow && !repeat && depth < MAX_DEPTH) visit(c.to!, depth + 1, [...path, nameOf(c.to!)], undefined);
      else if (follow && !repeat && depth >= MAX_DEPTH) capped = true;
    }
  };
  if (entry.start) visit(entry.start, 0, [nameOf(entry.start)], entry.fromLine);
  return { hops, capped, functions: expanded.size, files: files.size };
}
