# Ownership and Revenue Exposure

Synthetic examples for exploring path windows; these are not validated business models.

- [Executable queries](../services/playground/examples/ownership.yaml)
- [Repeatable dataset](../services/neo4j/examples/03-ownership-data.cypher)
- [Execution contract and capabilities](DOMAIN_USE_CASES.md)

The setup snippets below use `CREATE` for an empty scratch database. For the
playground, load the linked `MERGE` seed instead, as described in the
[startup instructions](../README.md#run-the-domain-playground-examples).
Queries marked **SUPPORTED** run with APOC or plain Cypher; **PROPOSED** queries
illustrate extensions that the current parser rejects.

**Business question.** Which companies connect to screened entities across
borders, through which intermediaries, and with how much economic exposure?
Country membership supplies screening context; it does not establish a legal
violation. Keep entity designations, jurisdiction, applicable restrictions,
effective dates, transaction details, and exemptions as separate inputs to a
rules evaluation.

### Ownership: a value at every hop

For a directed chain `A -OWNS-> B -OWNS-> C`, let each edge carry its ownership
fraction `share`, expressed between 0 and 1. A simple path-specific economic
interest at position `k` is:

```text
ownership(k) = product(share(i), i = 0..k)
A owns 15% of B; B owns 30% of C
A's path-specific interest: B = 15%; C = 4.5%
```

**Sample data (Cypher setup; synthetic screening flag):**

```cypher
CREATE (a:Company {id: 'COMPANY-A', country: 'US', revenueUsd: 100000000}),
       (b:Company {id: 'COMPANY-B', country: 'GB'}),
       (c:Company {id: 'COMPANY-C', country: 'RU', screeningFlag: true}),
       (a)-[:OWNS {share: 0.15, logShare: log(0.15)}]->(b),
       (b)-[:OWNS {share: 0.30, logShare: log(0.30)}]->(c),
       (a)-[:REVENUE_FROM {revenueShare: 0.20,
                            logRevenueShare: log(0.20)}]->(b),
       (b)-[:REVENUE_FROM {revenueShare: 0.40,
                            logRevenueShare: log(0.40)}]->(c);
```

**SUPPORTED S1: prefix ownership in log space.** The preprocessing above stores
`logShare` because the current path projector cannot evaluate `log(e.share)`.

```gql
MATCH p = (root:Company {id: 'COMPANY-A'})-[:OWNS*1..4]->(target:Company)
WHERE target.screeningFlag = true
RETURN p,
       root.id AS source,
       target.id AS target,
       position(e) AS position,
       e.share AS directShare,
       sum(e.logShare) OVER EDGES e ALONG PATH p (
         PARTITION BY matchnum(e)
         ORDER BY position(e)
         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
       ) AS logOwnership
ORDER BY source, target, position
```

In the client, compute `exp(logOwnership)` for each output row: approximately
`0.15` and `0.045`. The query itself returns logarithms, not percentages.
Exponentiation can also be applied in ordinary Cypher after an explicit
`apoc.window.runPathRows` call; the playground cannot wrap a window expression
in `exp(...)` or automatically compose that later stage.

The logarithm workaround requires complete, finite inputs with `0 < share <= 1`.
Validate this at ingestion: the current `sum` skips null inputs, and the query
does not reject missing factors. Represent zero
ownership separately or omit zero-ownership relationships from this model;
do not feed `log(0)` into the numeric sum. Exponentiation is approximate and
very small products can underflow. Native product support would need explicit
zero, missing-value, and precision semantics too.

**PROPOSED P1: direct prefix product; rejected by the current parser.**

```gql
MATCH p = (root:Company {id: 'COMPANY-A'})-[:OWNS*1..4]->(target:Company)
WHERE target.screeningFlag = true
RETURN p,
       position(e) AS position,
       product(e.share) OVER EDGES e ALONG PATH p (
         PARTITION BY matchnum(e)
         ORDER BY position(e)
         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
       ) AS ownership
```

This economic-interest model does not implement legal ownership rules. For
example, OFAC FAQ 401 describes blocking through qualifying intermediaries and
aggregation of blocked owners; a chain of two 50% holdings can result in a
blocked entity even though its simple economic product is 25%.
[OFAC FAQ 401](https://ofac.treasury.gov/faqs/401) explains the distinction.

### Revenue: a separate attribution model

`A -REVENUE_FROM-> B` means that B accounts for a fraction of A's revenue.
An illustrative proportional pass-through model attributes upstream customer
exposure by multiplying these revenue shares. It assumes that B's revenue mix
is representative of the revenue it generates for A; actual transaction tracing
can produce different results.

**SUPPORTED S2: prefix revenue attribution in log space.**

```gql
MATCH p = (root:Company {id: 'COMPANY-A'})-[:REVENUE_FROM*1..4]->(target:Company)
WHERE target.screeningFlag = true
RETURN p,
       root.id AS source,
       root.revenueUsd AS baseRevenueUsd,
       position(e) AS position,
       e.revenueShare AS directRevenueShare,
       sum(e.logRevenueShare) OVER EDGES e ALONG PATH p (
         PARTITION BY matchnum(e)
         ORDER BY position(e)
         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
       ) AS logRevenueExposure
ORDER BY source, position
```

Postprocess `baseRevenueUsd * exp(logRevenueExposure)`: the prefix at B is
USD 20 million and the prefix at C is USD 8 million. For exposure to the screened
terminal C, retain the terminal row only. Adding both prefixes would count
nested exposure twice. Ownership shares must not substitute for revenue shares.

Across multiple paths or screened endpoints, define disjoint attribution or
deduplicate actual revenue flows before summing amounts. A raw sum of all path
products is not generally a company's total exposure. Cyclic ownership needs
an explicit model beyond this bounded path example; the four-hop bound is an
analysis limit, not proof that all exposure was found.
