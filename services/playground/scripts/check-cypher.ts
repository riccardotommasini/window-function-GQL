import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { loadExamples } from "../src/server/exampleCatalog";
import { parseWindowQuery } from "../src/shared/parser";

// Generate fixtures from the actual parser, then execute both translations in
// embedded Neo4j. No Docker, listening port, or external database is required.
const neo4j = resolve("../neo4j");
const dir = resolve(neo4j, "target/cypher-rewrites");
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
const cases = loadExamples().map(({ id, query }) => ({ id, query }));
const table = "UNWIND [{i:0,k:null,v:null},{i:1,k:1,v:2},{i:2,k:1,v:3},{i:3,k:4,v:7}] AS t";
for (const direction of ["ASC", "DESC"]) {
  for (const frame of [
    "", "ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW",
    "ROWS BETWEEN 1 FOLLOWING AND 2 FOLLOWING", "ROWS BETWEEN 3 PRECEDING AND 2 PRECEDING",
    "GROUPS BETWEEN 1 PRECEDING AND 1 FOLLOWING", "GROUPS BETWEEN 3 FOLLOWING AND 4 FOLLOWING",
    "GROUPS BETWEEN 4 PRECEDING AND 3 PRECEDING", "RANGE BETWEEN 2 PRECEDING AND 2 FOLLOWING",
    "RANGE BETWEEN UNBOUNDED PRECEDING AND 2 FOLLOWING",
    "RANGE BETWEEN 1 PRECEDING AND UNBOUNDED FOLLOWING",
    "ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW EXCLUDE CURRENT ROW",
    "ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW EXCLUDE GROUP",
    "RANGE BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW EXCLUDE TIES"
  ]) {
    cases.push({ id: `frames-${direction}-${cases.length}`,
      query: `${table} RETURN t.i AS id, sum(t.v) OVER (ORDER BY t.k ${direction} ${frame}) AS total ORDER BY id` });
  }
  for (const func of ["rank", "row_number"]) cases.push({ id: `${func}-${direction}`,
    query: `${table} RETURN t.i AS id, ${func}() OVER (ORDER BY t.k ${direction}) AS total ORDER BY id` });
}
cases.push(
  { id: "empty-source", query: "UNWIND [] AS x RETURN x, sum(x) OVER () AS total" },
  { id: "null-partitions", query: "UNWIND [{k:null,v:2},{k:null,v:3},{k:1,v:4}] AS t RETURN t.k AS k, sum(t.v) OVER (PARTITION BY t.k) AS total" },
  { id: "helper-collision", query: "UNWIND [2,3] AS __cyw_rows RETURN __cyw_rows, sum(__cyw_rows) OVER () AS total" },
  { id: "zero-edge", query: "MATCH p=(a:RewriteNode {id:0})-[:REWRITE_EDGE*0..0]->(b) RETURN position(e) AS pos, sum(e.amount) OVER EDGES e ALONG PATH p (PARTITION BY matchnum(e)) AS total" },
  { id: "zero-node", query: "MATCH p=(a:RewriteNode {id:0})-[:REWRITE_EDGE*0..0]->(b) RETURN position(n) AS pos, sum(n.value) OVER NODES n ALONG PATH p (PARTITION BY matchnum(n)) AS total" },
  { id: "duplicate-path", query: "UNWIND [1,2] AS copy MATCH p=(a:RewriteNode {id:0})-[:REWRITE_EDGE*2..2]->(b:RewriteNode {id:2}) RETURN position(e) AS pos, sum(e.amount) OVER EDGES e ALONG PATH p (PARTITION BY matchnum(e) ORDER BY position(e) ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS total ORDER BY pos" },
  { id: "duplicate-path-value", query: "UNWIND [1,2] AS copy MATCH p=(a:RewriteNode {id:0})-[:REWRITE_EDGE*2..2]->(b:RewriteNode {id:2}) RETURN position(e) AS pos, sum(e.amount) OVER EDGES e ALONG PATH p (PARTITION BY p ORDER BY position(e) ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS total ORDER BY pos" },
  { id: "nodes-path", query: "MATCH p=(a:RewriteNode {id:0})-[:REWRITE_EDGE*2..2]->(b:RewriteNode {id:2}) RETURN position(n) AS pos, sum(n.value) OVER NODES n ALONG PATH p (PARTITION BY matchnum(n) ORDER BY position(n) ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS total ORDER BY pos" },
  { id: "node-rank", query: "MATCH p=(a:RewriteNode {id:0})-[:REWRITE_EDGE*2..2]->(b:RewriteNode {id:2}) RETURN position(n) AS pos, rank() OVER NODES n ALONG PATH p (PARTITION BY matchnum(n) ORDER BY n.value DESC) AS total ORDER BY pos" }
);
for (const { id, query } of cases) {
  const parsed = parseWindowQuery(query);
  if (!parsed.cypherQuery) throw new Error(`${id}: ${parsed.cypherDiagnostics?.join(" ")}`);
  writeFileSync(resolve(dir, `${id}.native.cypher`), parsed.cypherQuery);
  writeFileSync(resolve(dir, `${id}.apoc.cypher`), parsed.apocQuery);
}
console.log(`Checking ${cases.length} generated Cypher rewrites against the procedure backend.`);
const result = spawnSync("./mvnw", ["-q", "-Dtest=PlainCypherRewriteTest", `-Dcypher.fixtures=${dir}`, "test"], {
  cwd: neo4j, stdio: "inherit", env: process.env
});
if (result.error) console.error(result.error.message);
process.exit(result.status ?? 1);
