import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import neo4j from "neo4j-driver";
import request from "supertest";
import { describe, expect, test } from "vitest";
import { parseWindowQuery } from "../shared/parser";
import { apocBackend } from "../server/backends/apocBackend";
import { loadExamples } from "../server/exampleCatalog";
import { createApp } from "../server/app";

const examples = loadExamples();

describe("local Neo4j integration", () => {
  test(
    "runs domain catalog examples after repeatable sample-data loading",
    async (context) => {
      const uri = process.env.NEO4J_URI ?? "bolt://localhost:7687";
      const user = process.env.NEO4J_USER;
      const password = process.env.NEO4J_PASSWORD ?? "";
      const driver = user
        ? neo4j.driver(uri, neo4j.auth.basic(user, password), { connectionTimeout: 1000 })
        : neo4j.driver(uri, undefined, { connectionTimeout: 1000 });

      try {
        await driver.verifyConnectivity();
      } catch {
        await driver.close();
        context.skip();
        return;
      }

      try {
        const session = driver.session();
        try {
          for (const file of ["03-ownership-data.cypher", "04-supply-chain-data.cypher", "05-transport-data.cypher"]) {
            const seed = readFileSync(resolve("../neo4j/examples", file), "utf8");
            await session.run(seed);
            await session.run(seed);
          }
        } finally {
          await session.close();
        }

        const app = createApp({ driver });
        const catalog = await request(app).get("/api/examples").expect(200);
        const domainExamples = catalog.body.examples.filter((example: { id: string }) =>
          ["ownership-exposure", "revenue-exposure", "supply-chain-exposure", "transport-delay"].includes(example.id)
        );
        expect(domainExamples).toHaveLength(4);
        const results = new Map<string, Array<Record<string, unknown>>>();
        for (const example of domainExamples) {
          const response = await request(app)
            .post("/api/run")
            .send({ query: example.query, backendId: "apoc" })
            .expect(200);
          results.set(example.id, response.body.rows);
        }

        const ownership = results.get("ownership-exposure")!;
        expect(ownership.map((row) => row.position)).toEqual([0, 1]);
        expect(Math.exp(Number(ownership[0].logOwnership))).toBeCloseTo(0.15, 12);
        expect(Math.exp(Number(ownership[1].logOwnership))).toBeCloseTo(0.045, 12);

        const revenue = results.get("revenue-exposure")!;
        expect(revenue).toHaveLength(2);
        const revenueUsd = revenue.map((row) => Number(row.baseRevenueUsd) * Math.exp(Number(row.logRevenueExposure)));
        expect(revenueUsd[0]).toBeCloseTo(20_000_000);
        expect(revenueUsd[1]).toBeCloseTo(8_000_000);

        const supply = results.get("supply-chain-exposure")!;
        expect(supply.map((row) => [row.asOf, row.position])).toEqual([
          ["2026-10-01", 0], ["2026-10-01", 1], ["2026-10-15", 0], ["2026-10-15", 1]
        ]);
        for (const [index, expectedImpact] of [0.8, 0.4, 0.8, 0.6].entries()) {
          expect(Math.exp(Number(supply[index].logImpact))).toBeCloseTo(expectedImpact, 12);
        }

        const transport = results.get("transport-delay")!;
        expect(transport.map((row) => row.mode)).toEqual(["ship", "truck", "truck"]);
        expect(transport.map((row) => row.introducedDelayMinutes)).toEqual([240, 270, 270]);
        expect(transport.map((row) => row.slackMinutes)).toEqual([0, 180, 60]);
      } finally {
        await driver.close();
      }
    },
    30000
  );

  test(
    "runs the APOC backend when local Neo4j is reachable",
    async () => {
      const uri = process.env.NEO4J_URI ?? "bolt://localhost:7687";
      const user = process.env.NEO4J_USER;
      const password = process.env.NEO4J_PASSWORD ?? "";
      const driver = user
        ? neo4j.driver(uri, neo4j.auth.basic(user, password), { connectionTimeout: 1000 })
        : neo4j.driver(uri, undefined, { connectionTimeout: 1000 });

      try {
        await driver.verifyConnectivity();
      } catch {
        await driver.close();
        return;
      }

      try {
        const parsed = parseWindowQuery(examples[0].query);
        expect(parsed.kind).toBe("row-window");
        if (parsed.kind !== "row-window") {
          return;
        }

        const result = await apocBackend.run(parsed, { driver });
        expect(result.rows.length).toBeGreaterThan(0);
        expect(result.columns).toContain("rankPerSource");
        expect(result.timing.measurement).toBe("estimated-apoc");
      } finally {
        await driver.close();
      }
    },
    30000
  );
});
