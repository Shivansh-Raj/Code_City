# Graph JSON schema (schemaVersion 1)

Produced by `code-city analyze <repo>` into `.cache/<repo>/graph.json`; types live in `src/types.ts`.
Everything comes from analysis of the repo. Anything approximate carries `quality: "approximate"`, and any edge that is not
exactly known carries `confidence: "inferred"`.

    Graph { schemaVersion: 1, meta, nodes[], edges[], issues[] }

## meta
`repo, root, commit, generatedAt, analyzerVersion, configHash`, `defaultView` (`"file"` when fewer than
`minServicesForServiceView` services were detected, else `"service"`), `serviceCount`, `services[]` (dir paths),
`zones[{id, role: product|tests|aux, sloc, files}]`, `languages{lang: sloc}`, `unparsable[{path, reason}]`,
`toolReports{pytest, coverage: "used"|"none"}`, `notes[]`.

## nodes
| field | meaning |
|---|---|
| `id` | stable, path-based. Files/dirs use the repo-relative path; functions `path#qualname` (`~N` suffix on duplicates); externals `ext:<stdlib or thirdparty>:<name>`; repo root is `.` |
| `kind` | `repo`, `dir`, `file`, `function`, `external` |
| `zone`, `role` | top-level directory and its role (`product`, `tests`, `aux`). Tests/aux are excluded from product-risk rollups |
| `service`, `isService` | owning service dir (for the service-level view) |
| `archive` | non-code file; rendered as a flat lot, not parsed |
| `quality` | `exact` (real parser), `approximate` (regex fallback), `none` |
| `metrics` | `loc, sloc, bytes, files, codeFiles, functions, classes, complexity` (max McCabe), `complexityMean, complexitySum, markers, fanIn, fanOut, extFanOut`; later `churn30d, churnTotal, authors` |
| `risk` | (M4) `score 0-100, level, factors[{name, raw, normalized, weight, contribution}], droppedFactors[]` |

## edges
`{from, to, kind: import|external|http|grpc|queue|config|process, weight, confidence: detected|inferred, evidence[{file,line,text}]}`.
`import` = file to file inside the repo, `external` = file to an `external` node. `weight` = number of import statements (evidence capped at 10).

## issues
`{id, nodeId, line?, severity 1-5, source: todo|linter|typecheck|test|complexity|parse-error|broken-import, message}`.

## `meta.deps` (dependency manifests)
`{manifests[{path,ecosystem,kind: manifest|lock}], declared[{name,ecosystem,spec,version,scope: runtime|dev|optional,direct,manifest,line,license?,usage: seen|not-seen|unknown,usedBy[]}], undeclared[{name,ecosystem,files,zones}], notes[]}`.
`usage` is static: `not-seen` means no import of that name was found (it may be a tool or plugin that is run, not imported). Vulnerability/outdated data is not provided.

## `meta.api` (API surface)
`Endpoint[]`: `{dir: in|out, kind: http|ws|cron|cli, method, path, host?, file, line, via, confidence: detected|inferred, text}`. Outbound hosts that are not known runtime systems also become `system:host:<host>` external nodes with `http` edges.
