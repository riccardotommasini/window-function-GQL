import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stringify } from "yaml";
import { afterEach, describe, expect, test } from "vitest";
import { loadExamples } from "../server/exampleCatalog";

const directories: string[] = [];

function fixtureDirectory() {
  const directory = mkdtempSync(join(tmpdir(), "gwl-domain-catalog-"));
  directories.push(directory);
  return directory;
}

function example(id: string) {
  return {
    id, title: id, database: "gwl-demo/ownership", description: "Synthetic ownership query",
    supportedBackends: ["apoc", "cypher"], tags: ["ownership"],
    query: "MATCH (company:Company) RETURN company"
  };
}

afterEach(() => {
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

describe("domain example catalogs", () => {
  test("preserves standalone catalogs and resolves included files relative to the root file", () => {
    const directory = fixtureDirectory();
    const root = join(directory, "catalog.yaml");
    mkdirSync(join(directory, "domains"));
    writeFileSync(root, stringify({ examples: [example("core")] }));
    expect(loadExamples(root).map(({ id }) => id)).toEqual(["core"]);

    writeFileSync(root, stringify({ examples: [example("core")], catalogs: ["domains/ownership.yaml"] }));
    const domain = join(directory, "domains/ownership.yaml");
    writeFileSync(domain, stringify({ examples: [example("ownership")] }));
    expect(loadExamples(root).map(({ id }) => id)).toEqual(["core", "ownership"]);

    writeFileSync(domain, stringify({ examples: [example("updated-ownership")] }));
    expect(loadExamples(root).map(({ id }) => id)).toEqual(["core", "updated-ownership"]);
  });

  test("rejects duplicate IDs across domain files", () => {
    const directory = fixtureDirectory();
    const root = join(directory, "catalog.yaml");
    writeFileSync(root, stringify({ examples: [], catalogs: ["ownership.yaml", "supply-chain.yaml"] }));
    for (const name of ["ownership.yaml", "supply-chain.yaml"]) {
      writeFileSync(join(directory, name), stringify({ examples: [example("duplicate")] }));
    }
    expect(() => loadExamples(root)).toThrow('Duplicate example id "duplicate"');
  });

  test.each([
    { catalogs: "ownership.yaml" },
    { catalogs: null },
    { catalogs: [null] },
    { catalogs: [""] }
  ])("rejects invalid catalog path lists: $catalogs", ({ catalogs }) => {
    const root = join(fixtureDirectory(), "catalog.yaml");
    writeFileSync(root, stringify({ examples: [], catalogs }));
    expect(() => loadExamples(root)).toThrow("Catalogs must be a list of non-empty file paths");
  });

  test("rejects malformed or nested domain catalogs", () => {
    const directory = fixtureDirectory();
    const root = join(directory, "catalog.yaml");
    const domain = join(directory, "ownership.yaml");
    writeFileSync(root, stringify({ examples: [], catalogs: ["ownership.yaml"] }));
    writeFileSync(domain, stringify({ examples: "invalid" }));
    expect(() => loadExamples(root)).toThrow('Examples YAML must contain an "examples" list');
    writeFileSync(domain, stringify({ examples: [], catalogs: ["catalog.yaml"] }));
    expect(() => loadExamples(root)).toThrow("Only the root catalog may include other catalogs");
  });
});
