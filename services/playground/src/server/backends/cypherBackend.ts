import { performance } from "node:perf_hooks";
import { normalizeRecordForJson } from "../normalization";
import type { BackendAdapter } from "./types";

export const cypherBackend: BackendAdapter = {
  async run(parsed, context) {
    if (!parsed.cypherQuery) throw new Error(parsed.cypherDiagnostics?.join(" ") || "No plain Cypher rewrite is available.");
    const session = context.driver.session();
    try {
      const start = performance.now();
      const result = await session.run(parsed.cypherQuery);
      const rows = result.records.map((record) => normalizeRecordForJson(record.toObject()));
      const windowedQueryMs = performance.now() - start;
      const sourceStart = performance.now();
      const sourceResult = await session.run(parsed.sourceQuery);
      for (const record of sourceResult.records) record.toObject();
      const sourceQueryMs = performance.now() - sourceStart;
      const windowOverheadMs = windowedQueryMs - sourceQueryMs;
      return {
        backendId: "cypher", rewrite: parsed.cypherQuery, sourceQuery: parsed.sourceQuery,
        columns: parsed.visibleColumns, rows, diagnostics: parsed.diagnostics,
        durationMs: Math.round(windowedQueryMs),
        timing: { sourceQueryMs, windowedQueryMs, windowOverheadMs,
          overheadPercentOfSource: sourceQueryMs > 0 ? windowOverheadMs / sourceQueryMs * 100 : null,
          measurement: "estimated-cypher" }
      };
    } finally {
      await session.close();
    }
  }
};
