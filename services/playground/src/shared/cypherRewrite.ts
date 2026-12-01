import { quoteCypherIdentifier as q } from "./rewrite";
import type { FrameBoundary, FrameSpecAst, ParseResult } from "./types";

/** List-based reference translation. No custom procedures or native window syntax. */
export function withCypherRewrite<T extends ParseResult>(parsed: T): T {
  try {
    return { ...parsed, cypherQuery: buildCypherRewrite(parsed), cypherDiagnostics: [] };
  } catch (error) {
    return { ...parsed, cypherDiagnostics: [error instanceof Error ? error.message : String(error)] };
  }
}

export function buildCypherRewrite(parsed: ParseResult): string {
  if (parsed.visibleColumns.length > parsed.visibleProjections.length + 1) {
    throw new Error("Plain Cypher does not expose the procedure's partition IDs. Turn off Include partition id.");
  }
  const frame: FrameSpecAst = parsed.window.frame ?? {
    mode: "RANGE", start: { kind: "UNBOUNDED_PRECEDING" }, end: { kind: "CURRENT_ROW" }
  };
  validateFrame(frame, parsed.spec.orderBy.length);

  // Helpers must not shadow names in the source query, aliases, or map keys.
  let prefix = "__cyw";
  while (parsed.originalQuery.includes(prefix) || parsed.sourceColumns.some((c) => c.includes(prefix))) prefix += "_";
  const n = (name: string) => `${prefix}_${name}`;
  const row = n("row"), rows = n("rows"), ordinal = n("ordinal"), partition = n("partition");
  const indices = n("indices"), starts = n("peerStarts"), i = n("i"), j = n("j"), k = n("k");
  const group = n("group"), values = n("values"), result = n("result");
  const peer = (left: string, right: string) => parsed.spec.orderBy.map(({ column }) => {
    const a = `${left}.${q(column)}`, b = `${right}.${q(column)}`;
    return `(coalesce(${a} = ${b}, false) OR (${a} IS NULL AND ${b} IS NULL))`;
  }).join(" AND ") || "true";
  const groupOf = (index: string) => `(size([${k} IN ${starts} WHERE ${k} <= ${index}]) - 1)`;
  const sourceMap = `{${parsed.sourceColumns.map((c) => `${q(c)}: ${q(c)}`).join(", ")}}`;
  const lines = ["// Plain Cypher: collect bindings, expand occurrences, evaluate each frame.",
    "CALL {", ...parsed.sourceQuery.split("\n").map((line) => `  ${line}`), "}",
    `WITH collect(${sourceMap}) AS ${rows}`];

  if (parsed.kind === "path-window") {
    const source = n("source"), elements = n("elements"), pos = n("position");
    const ps = parsed.pathSpec;
    const additions = [
      `${q(ps.elementAlias)}: ${elements}[${pos}]`, `${q(ps.positionAlias)}: ${pos}`,
      ...(ps.sourceAlias ? [`${q(ps.sourceAlias)}: ${source}`] : []),
      ...ps.project.map((p) => `${q(p.as)}: ${elements}[${pos}].${q(p.property)}`)
    ];
    lines.push(
      `UNWIND range(0, size(${rows}) - 1) AS ${source}`,
      `WITH ${rows}[${source}] AS ${row}, ${source}`,
      `WITH *, ${ps.elements === "EDGES" ? "relationships" : "nodes"}(${row}.${q(ps.path)}) AS ${elements}`,
      `UNWIND range(0, size(${elements}) - 1) AS ${pos}`,
      `WITH ${row}{.*, ${additions.join(", ")}} AS ${row}, ${source}, ${pos}`,
      `ORDER BY ${source}, ${pos}`,
      `WITH collect(${row}) AS ${rows}`
    );
  }

  // The extra ordinal resolves positional ties, but is never part of peer equality.
  const order = parsed.spec.orderBy.flatMap(({ column, direction }) => [
    `CASE WHEN ${row}.${q(column)} IS NULL THEN 0 ELSE 1 END ${direction}`,
    `${row}.${q(column)} ${direction}`
  ]);
  lines.push(
    `UNWIND range(0, size(${rows}) - 1) AS ${ordinal}`,
    `WITH ${rows}[${ordinal}] AS ${row}, ${ordinal}`,
    `WITH ${row}{.*, ${q(ordinal)}: ${ordinal}} AS ${row}`,
    `ORDER BY ${[...order, `${row}.${q(ordinal)}`].join(", ")}`,
    `WITH [${(parsed.spec.partitionBy ?? []).map((c) => `${row}.${q(c)}`).join(", ")}] AS ${n("key")}, collect(${row}) AS ${partition}`,
    `WITH ${partition}, range(0, size(${partition}) - 1) AS ${indices}`,
    `WITH *, [${j} IN ${indices} WHERE ${j} = 0 OR NOT (${peer(`${partition}[${j}]`, `${partition}[${j} - 1]`)})] AS ${starts}`,
    `UNWIND ${indices} AS ${i}`,
    `WITH *, ${partition}[${i}] AS ${row}, ${groupOf(i)} AS ${group}`
  );

  const boundary = (bound: FrameBoundary, side: "start" | "end"): string => {
    if (bound.kind.startsWith("UNBOUNDED")) return "true";
    const comparator = side === "start" ? ">=" : "<=";
    if (frame.mode === "ROWS" || frame.mode === "GROUPS") {
      const current = frame.mode === "ROWS" ? i : group;
      const candidate = frame.mode === "ROWS" ? j : groupOf(j);
      const target = bound.kind === "CURRENT_ROW" ? current
        : `${current} ${bound.kind === "PRECEDING" ? "-" : "+"} ${bound.value}`;
      return `${candidate} ${comparator} ${target}`;
    }
    if (bound.kind === "CURRENT_ROW") return `${groupOf(j)} ${comparator} ${group}`;
    const { column, direction } = parsed.spec.orderBy[0];
    const current = `${row}.${q(column)}`, candidate = `${partition}[${k}].${q(column)}`;
    const sign = (bound.kind === "PRECEDING") === (direction === "ASC") ? "-" : "+";
    const op = direction === "ASC" ? comparator : side === "start" ? "<=" : ">=";
    const matches = `[${k} IN ${indices} WHERE CASE WHEN ${current} IS NULL THEN ${candidate} IS NULL ELSE ${candidate} ${op} ${current} ${sign} ${bound.value} END]`;
    const limit = side === "start" ? `coalesce(head(${matches}), size(${partition}))` : `coalesce(last(${matches}), -1)`;
    return `${j} ${comparator} ${limit}`;
  };

  if (parsed.spec.function === "sum") {
    const predicates = [boundary(frame.start, "start"), boundary(frame.end, "end")];
    if (frame.exclude === "CURRENT_ROW") predicates.push(`${j} <> ${i}`);
    if (frame.exclude === "GROUP") predicates.push(`NOT (${peer(`${partition}[${j}]`, row)})`);
    if (frame.exclude === "TIES") predicates.push(`(${j} = ${i} OR NOT (${peer(`${partition}[${j}]`, row)}))`);
    predicates.push(`${partition}[${j}].${q(parsed.spec.input!)} IS NOT NULL`);
    lines.push(
      `WITH *, [${j} IN ${indices} WHERE ${predicates.join(" AND ")} | ${partition}[${j}].${q(parsed.spec.input!)}] AS ${values}`,
      `WITH *, CASE WHEN size(${values}) = 0 THEN null ELSE reduce(${n("sum")} = 0, ${n("value")} IN ${values} | ${n("sum")} + ${n("value")}) END AS ${result}`
    );
  } else {
    lines.push(`WITH *, ${parsed.spec.function === "rank" ? `${starts}[${group}]` : i} + 1 AS ${result}`);
  }
  lines.push(
    `RETURN ${parsed.visibleColumns.map((c) => `${c === parsed.window.alias ? result : `${row}.${q(c)}`} AS ${q(c)}`).join(",\n       ")}`,
    parsed.finalOrderBy ? `ORDER BY ${parsed.finalOrderBy}` : `ORDER BY ${row}.${q(ordinal)}`
  );
  return lines.join("\n");
}

function validateFrame(frame: FrameSpecAst, orderCount: number) {
  const precedence = ["UNBOUNDED_PRECEDING", "PRECEDING", "CURRENT_ROW", "FOLLOWING", "UNBOUNDED_FOLLOWING"];
  if (frame.start.kind === "UNBOUNDED_FOLLOWING" || frame.end.kind === "UNBOUNDED_PRECEDING" ||
      precedence.indexOf(frame.end.kind) < precedence.indexOf(frame.start.kind)) {
    throw new Error("The frame end cannot precede its start.");
  }
  for (const bound of [frame.start, frame.end]) {
    if (bound.kind !== "PRECEDING" && bound.kind !== "FOLLOWING") continue;
    const value = bound.value ?? "";
    const numeric = /^\d+(?:\.\d+)?$/.test(value);
    if (frame.mode !== "RANGE") {
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) {
        throw new Error("Plain Cypher requires nonnegative integer ROWS/GROUPS offsets.");
      }
    } else {
      if (orderCount !== 1) throw new Error("Offset RANGE frames require exactly one order key.");
      if (!numeric && !/^duration\(\s*(['"])P[0-9YMWDTHS.]+\1\s*\)$/i.test(value)) {
        throw new Error("Plain Cypher supports numeric or nonnegative ISO duration literals in RANGE frames.");
      }
    }
  }
}
