import { describe, expect, test } from "vitest";
import { parseWindowQuery } from "../shared/parser";
import { loadExamples } from "../server/exampleCatalog";

describe("plain Cypher translation", () => {
  test.each(loadExamples())("translates $id without window procedures", ({ query }) => {
    const parsed = parseWindowQuery(query);
    expect(parsed.cypherDiagnostics).toEqual([]);
    expect(parsed.cypherQuery).toContain("collect(");
    expect(parsed.cypherQuery).not.toContain("apoc.window");
    expect(parsed.cypherQuery).not.toMatch(/\bOVER\s+(?:\(|EDGES|NODES)/);
  });

  test.each(["EDGES e", "NODES n"])("accepts %s with private source metadata", (domain) => {
    const alias = domain.endsWith("e") ? "e" : "n";
    const parsed = parseWindowQuery(`MATCH p=(a)-[*0..2]->(b)
      RETURN position(${alias}) AS pos,
      sum(${alias}.value) OVER ${domain} ALONG PATH p (PARTITION BY matchnum(${alias}) ORDER BY position(${alias})) AS total`);
    expect(parsed.kind).toBe("path-window");
    if (parsed.kind !== "path-window") return;
    expect(parsed.pathSpec.sourceAlias).toBeDefined();
    expect(parsed.spec.partitionBy).toEqual([parsed.pathSpec.sourceAlias]);
    expect(parsed.visibleColumns).not.toContain(parsed.pathSpec.sourceAlias);
    expect(parsed.cypherQuery).toContain(domain.startsWith("EDGES") ? "relationships(" : "nodes(");
  });

  test("keeps saved queries in the previous syntax executable", () => {
    const parsed = parseWindowQuery("MATCH p=(a)-[*]->(b) RETURN sum(e.x) OVER PATH p EDGES AS e () AS total");
    expect(parsed.kind).toBe("path-window");
    expect(parsed.cypherQuery).toBeDefined();
  });

  test("rejects unimplemented steps explicitly", () => {
    expect(() => parseWindowQuery("MATCH p=(a)-[*]->(b) RETURN sum(e.x) OVER STEPS (s,e,t) ALONG PATH p () AS total"))
      .toThrow("STEPS is not implemented");
  });

  test.each(["ORDER BY matchnum(e)", "PARTITION BY matchnum(e) + 1"])("rejects private metadata in %s", (spec) => {
    expect(() => parseWindowQuery(`MATCH p=(a)-[*]->(b) RETURN sum(e.x) OVER EDGES e ALONG PATH p (${spec}) AS total`))
      .toThrow("whole partition key");
  });

  test("does not shadow a visible source column", () => {
    const parsed = parseWindowQuery("MATCH p=(a)-[*]->(b) RETURN a.x AS __gw_source, sum(e.x) OVER EDGES e ALONG PATH p (PARTITION BY matchnum(e)) AS total");
    if (parsed.kind !== "path-window") throw new Error("Expected path query");
    expect(parsed.pathSpec.sourceAlias).not.toBe("__gw_source");
  });

  test("gives a reason when a RANGE offset cannot be translated", () => {
    const parsed = parseWindowQuery("MATCH (a) RETURN sum(a.x) OVER (ORDER BY a.y RANGE BETWEEN $offset PRECEDING AND CURRENT ROW) AS total");
    expect(parsed.cypherQuery).toBeUndefined();
    expect(parsed.cypherDiagnostics?.join(" ")).toContain("literal");
    expect(parsed.apocQuery).toContain("CALL apoc.window.runRows");
  });

  test("does not treat equal ordering values as different peers", () => {
    const parsed = parseWindowQuery("UNWIND [1,1,2] AS x RETURN x, rank() OVER (ORDER BY x) AS r");
    const peerLine = parsed.cypherQuery!.split("\n").find((line) => line.includes("AS __cyw_peerStarts"))!;
    expect(peerLine).not.toContain("ordinal");
  });
});
