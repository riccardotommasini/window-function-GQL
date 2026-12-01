# Supply-Chain Exposure

Synthetic examples for exploring path windows; these are not validated business models.

- [Executable queries](../services/playground/examples/supply-chain.yaml)
- [Repeatable dataset](../services/neo4j/examples/04-supply-chain-data.cypher)
- [Execution contract and capabilities](DOMAIN_USE_CASES.md)

The setup snippets below use `CREATE` for an empty scratch database. For the
playground, load the linked `MERGE` seed instead, as described in the
[startup instructions](../README.md#run-the-domain-playground-examples).
Queries marked **SUPPORTED** run with APOC or plain Cypher; **PROPOSED** queries
illustrate extensions that the current parser rejects.

**Business question.** If a specified supplier fails, which downstream companies
lose the most production, through which chains, and how does exposure change?

Orient `supplier -SUPPLIES-> customer`. A dependency factor is the fraction
of the customer's production lost when that supplier completely fails. For a
linear scenario with proportional propagation and no substitution:

```text
pathImpact(k, t) = initialShock * product(dependency(i, t), i = 0..k)
S -> M: dependency 0.8; M -> R: dependency 0.5
Complete failure of S: M loses 80%; R loses 40% along this path
```

These coefficients describe a deterministic scenario, not independent failure
probabilities. Inventory, alternative suppliers, capacity, and recovery times
require a richer model.

**Sample data (Cypher setup; discrete snapshots):**

```cypher
CREATE (s:Company {id: 'SUPPLIER'}),
       (m:Company {id: 'MANUFACTURER'}),
       (r:Company {id: 'RETAILER'}),
       (s)-[:SUPPLIES {asOf: date('2026-10-01'), dependency: 0.8,
                         logDependency: log(0.8)}]->(m),
       (m)-[:SUPPLIES {asOf: date('2026-10-01'), dependency: 0.5,
                         logDependency: log(0.5)}]->(r),
       (s)-[:SUPPLIES {asOf: date('2026-10-15'), dependency: 0.8,
                         logDependency: log(0.8)}]->(m),
       (m)-[:SUPPLIES {asOf: date('2026-10-15'), dependency: 0.75,
                         logDependency: log(0.75)}]->(r);
```

**SUPPORTED S3: compare per-hop exposure at two snapshots.**

```gql
UNWIND [date('2026-10-01'), date('2026-10-15')] AS asOf
MATCH p = (supplier:Company {id: 'SUPPLIER'})-[:SUPPLIES*1..4]->(customer:Company {id: 'RETAILER'})
WHERE all(rel IN relationships(p) WHERE rel.asOf = asOf)
RETURN p,
       asOf,
       supplier.id AS source,
       customer.id AS target,
       position(e) AS position,
       e.dependency AS dependency,
       sum(e.logDependency) OVER EDGES e ALONG PATH p (
         PARTITION BY matchnum(e), asOf
         ORDER BY position(e)
         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
       ) AS logImpact
ORDER BY asOf, position
```

For `initialShock = 1`, exponentiating the results gives `[0.8, 0.4]` on
October 1 and `[0.8, 0.6]` on October 15. R's exposure rises by 20 percentage
points. The source match chooses a path ending at R; its position-zero result
describes the prefix ending at M. Every edge must belong to the same snapshot;
the window does not enforce temporal validity automatically. Production data
may instead use validity intervals filtered at each chosen snapshot.

To answer **which companies are most exposed**, run the path stage for the
desired destinations, select terminal values, resolve overlap across paths,
and materialize one exposure per `(company, scenario, asOf)`. A subsequent
ordinary row window can rank these records using `rank() OVER (PARTITION BY
scenario, asOf ORDER BY exposure DESC)`. Compute date-to-date differences in
the client or ordinary Cypher; window `lag` would make this more direct but is
not implemented. A time `RANGE` frame compares dated observations; a positional
`ROWS` frame counts supply-chain hops. They answer different questions.

Native `product(e.dependency)` would remove the log workaround. A dependency
product by itself does not solve shared-supplier overlap, nonlinear production
constraints, or feedback cycles. Those need scenario aggregation or simulation
outside this window kernel.
