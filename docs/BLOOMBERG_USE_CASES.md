# Bloomberg Use Cases for GQL Path Windows

These three use cases come from discussions with Bloomberg: sanctions exposure
through corporate chains, supply-chain failure exposure over time, and delay
propagation across transport legs. The examples below are synthetic models for
exploring the query language, not Bloomberg data or validated business models.

## What the paper contributes

The supplied draft, *From Path Finding to Path Analytics: Window Functions over
Property Graphs*, by Domagoj Vrnoc and Riccardo Tommasini (attachment
`Window_Functions_GQL__Shared_(1).pdf`), provides the semantic foundation:

- Section 3.3 and Listing 21 distinguish ranking **whole path bindings** from
  computing over their internal elements. `PARTITION BY p` alone does not
  descend into a path.
- Section 3.5, Listings 27-29, unfolds an already matched path into **element
  occurrences**, then applies ordinary frames. This directly supports an
  exposure or delay value at every hop. Listings 30-31 distinguish value-based
  `RANGE` frames from peer-based `GROUPS` frames.
- Section 3.5 distinguishes row-emitting, vector, and annotated-path results.
  The prototype implements the first: one row per element occurrence.
- Listings 32-33 propose `FRAME MATCH ... WITHIN p` for local path context.
  Such frames could describe ownership intermediaries or transport handoffs,
  but are not implemented here.
- The discussion following Listings 34-36 requires finite candidate paths and
  cautions against enumerating every walk before filtering for path modes.
  The examples below therefore bound traversal before applying windows.

The draft helps explain the iteration domain, framing, cardinality, and staging.
It does not provide an ownership product, a sanctions rules engine, or a
stateful delay-propagation operator. Those are application models or extensions
developed below. The alternative syntaxes in Listings 22-26 are draft proposals;
the examples here use the current `OVER EDGES e ALONG PATH p` form.

## Execution contract and support matrix

The playground catalog includes **Bloomberg: Ownership exposure** (S1),
**Bloomberg: Revenue exposure** (S2), **Bloomberg: Supply-chain exposure over
time** (S3), and **Bloomberg: Transport delay accumulation** (S4). Click
**Reload** to refresh the catalog. Neo4j startup loads
[03-bloomberg-data.cypher](../services/neo4j/examples/03-bloomberg-data.cypher),
which uses `MERGE` so reloading the seed does not duplicate the sample paths.
See the [startup instructions](../README.md#run-the-bloomberg-playground-examples).
For an external database, execute that seed file before using the catalog.

`gql` blocks marked **SUPPORTED** use the playground's current GQL-like extension,
which rewrites to `apoc.window.*`; this is not a claim of standard GQL or native
Neo4j syntax. Run them with the **APOC backend**. The standalone `CREATE` blocks
below are an alternative setup for a separate scratch database; do not run them
over the preloaded playground fixture, because `CREATE` duplicates its data.
The playground query editor rejects data mutations.

| Capability | Current prototype | Work still required |
| --- | --- | --- |
| Prefix and rolling sums over path edges or nodes | Supported through `ALONG PATH`, position ordering, and explicit frames | Supply meaningful numeric inputs |
| Ownership and dependency products | Supported indirectly for strictly positive factors: store natural logs, window with `sum`, exponentiate afterward | Native `product`; zero/null policy and precision rules |
| Scalar arithmetic on the expanded element | Direct properties and `position(element)` only | Expression evaluation after path expansion, such as `log(e.share)` or `e.delay - e.slack` |
| Exposure ranking and numeric temporal windows | Supported as separate row-window queries | Materialize path results and apply business aggregation first |
| Temporal-duration `RANGE` offsets | Supported by APOC and plain Cypher | SQLite backend accepts numeric offsets only; it does not execute path windows |
| Multiple window stages and filtering window results | Explicit procedure calls or client staging are possible | Playground rewrites only one window expression in the final projection; no `QUALIFY` rewrite |
| `min`, `max`, `lag`, `lead`, and `product` | Not implemented as window functions | Parser, rewrite/types, Java evaluator, and relevant backend changes |
| Path-scoped pattern frames, vector or annotated-path output | Not implemented | Semantics and execution support beyond row-emitting windows |
| Traversal, cross-path business aggregation, and simulation | Separate from window evaluation | Path selection, deduplication, attribution, scenario/state management |

All path queries retain `p` and expose zero-based `position(e)`. Two routes with
the same endpoints must remain separate partitions. Match each logical path
once before expansion: duplicate source bindings for the same `p` duplicate
its elements and can inflate a sum. If a path is evaluated for multiple
snapshots or scenarios, include those identifiers in its partition key too.

## 1. Sanctions exposure through ownership and revenue chains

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
CREATE (a:BBCompany {id: 'BB-A', country: 'US', revenueUsd: 100000000}),
       (b:BBCompany {id: 'BB-B', country: 'GB'}),
       (c:BBCompany {id: 'BB-C', country: 'RU', screeningFlag: true}),
       (a)-[:BB_OWNS {share: 0.15, logShare: log(0.15)}]->(b),
       (b)-[:BB_OWNS {share: 0.30, logShare: log(0.30)}]->(c),
       (a)-[:BB_REVENUE_FROM {revenueShare: 0.20,
                            logRevenueShare: log(0.20)}]->(b),
       (b)-[:BB_REVENUE_FROM {revenueShare: 0.40,
                            logRevenueShare: log(0.40)}]->(c);
```

**SUPPORTED S1: prefix ownership in log space.** The preprocessing above stores
`logShare` because the current path projector cannot evaluate `log(e.share)`.

```gql
MATCH p = (root:BBCompany {id: 'BB-A'})-[:BB_OWNS*1..4]->(target:BBCompany)
WHERE target.screeningFlag = true
RETURN p,
       root.id AS source,
       target.id AS target,
       position(e) AS position,
       e.share AS directShare,
       sum(e.logShare) OVER EDGES e ALONG PATH p (
         PARTITION BY p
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
MATCH p = (root:BBCompany {id: 'BB-A'})-[:BB_OWNS*1..4]->(target:BBCompany)
WHERE target.screeningFlag = true
RETURN p,
       position(e) AS position,
       product(e.share) OVER EDGES e ALONG PATH p (
         PARTITION BY p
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

`A -BB_REVENUE_FROM-> B` means that B accounts for a fraction of A's revenue.
An illustrative proportional pass-through model attributes upstream customer
exposure by multiplying these revenue shares. It assumes that B's revenue mix
is representative of the revenue it generates for A; actual transaction tracing
can produce different results.

**SUPPORTED S2: prefix revenue attribution in log space.**

```gql
MATCH p = (root:BBCompany {id: 'BB-A'})-[:BB_REVENUE_FROM*1..4]->(target:BBCompany)
WHERE target.screeningFlag = true
RETURN p,
       root.id AS source,
       root.revenueUsd AS baseRevenueUsd,
       position(e) AS position,
       e.revenueShare AS directRevenueShare,
       sum(e.logRevenueShare) OVER EDGES e ALONG PATH p (
         PARTITION BY p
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

## 2. Supply-chain failure exposure over time

**Business question.** If a specified supplier fails, which downstream companies
lose the most production, through which chains, and how does exposure change?

Orient `supplier -BB_SUPPLIES-> customer`. A dependency factor is the fraction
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
CREATE (s:BBCompany {id: 'BB-S'}),
       (m:BBCompany {id: 'BB-M'}),
       (r:BBCompany {id: 'BB-R'}),
       (s)-[:BB_SUPPLIES {asOf: date('2026-10-01'), dependency: 0.8,
                         logDependency: log(0.8)}]->(m),
       (m)-[:BB_SUPPLIES {asOf: date('2026-10-01'), dependency: 0.5,
                         logDependency: log(0.5)}]->(r),
       (s)-[:BB_SUPPLIES {asOf: date('2026-10-15'), dependency: 0.8,
                         logDependency: log(0.8)}]->(m),
       (m)-[:BB_SUPPLIES {asOf: date('2026-10-15'), dependency: 0.75,
                         logDependency: log(0.75)}]->(r);
```

**SUPPORTED S3: compare per-hop exposure at two snapshots.**

```gql
UNWIND [date('2026-10-01'), date('2026-10-15')] AS asOf
MATCH p = (supplier:BBCompany {id: 'BB-S'})-[:BB_SUPPLIES*1..4]->(customer:BBCompany {id: 'BB-R'})
WHERE all(rel IN relationships(p) WHERE rel.asOf = asOf)
RETURN p,
       asOf,
       supplier.id AS source,
       customer.id AS target,
       position(e) AS position,
       e.dependency AS dependency,
       sum(e.logDependency) OVER EDGES e ALONG PATH p (
         PARTITION BY p, asOf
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

## 3. Delay propagation across ships, trucks, and handoffs

**Business question.** Where was delay introduced, how much survives subsequent
buffers, and which downstream arrivals or transfers become late?

Model event occurrences as nodes and transport legs as edges. Repeated visits
to the same port must use distinct event occurrences. A path represents one
shipment itinerary, including transfers between carriers or transport modes.
Select an itinerary and enforce temporal continuity before applying windows;
graph connectivity alone does not establish a feasible journey.

**Sample data (Cypher setup; one itinerary):**

```cypher
CREATE (a:BBStop {id: 'BB-J1-0'}),
       (b:BBStop {id: 'BB-J1-1'}),
       (c:BBStop {id: 'BB-J1-2'}),
       (d:BBStop {id: 'BB-J1-3'}),
       (a)-[:BB_LEG {journey: 'BB-J1', mode: 'ship',
                    newDelayMinutes: 240, slackMinutes: 0}]->(b),
       (b)-[:BB_LEG {journey: 'BB-J1', mode: 'truck',
                    newDelayMinutes: 30, slackMinutes: 180}]->(c),
       (c)-[:BB_LEG {journey: 'BB-J1', mode: 'truck',
                    newDelayMinutes: 0, slackMinutes: 60}]->(d);
```

**SUPPORTED S4: cumulative newly introduced delay, before buffer recovery.**

```gql
MATCH p = (origin:BBStop {id: 'BB-J1-0'})-[:BB_LEG*1..8]->(destination:BBStop {id: 'BB-J1-3'})
WHERE all(rel IN relationships(p) WHERE rel.journey = 'BB-J1')
RETURN p,
       position(e) AS position,
       e.mode AS mode,
       e.newDelayMinutes AS newDelayMinutes,
       e.slackMinutes AS slackMinutes,
       sum(e.newDelayMinutes) OVER EDGES e ALONG PATH p (
         PARTITION BY p
         ORDER BY position(e)
         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
       ) AS introducedDelayMinutes
ORDER BY position
```

The output is `[240, 270, 270]` minutes. Each edge stores **new** delay, not a
cumulative observed lateness; summing repeated lateness observations would
double-count delay. Changing the frame to `ROWS BETWEEN 1 PRECEDING AND CURRENT
ROW` gives a two-leg diagnostic, not a time interval or a prediction.

### Buffer-aware propagation requires another computation

Under a simple buffer model, with arrival lateness `D` and initial delay zero:

```text
D[-1] = 0
D[i] = max(0, D[i-1] + newDelayMinutes[i] - slackMinutes[i])
```

The fixture yields `[240, 90, 30]` minutes. A single prefix sum cannot model the
clamp to zero: unused slack before a disruption cannot be banked indefinitely.
`lag` over the raw inputs would not supply recursively computed `D[i-1]`.

This particular recurrence can be expressed with staged windows, without a
general recursive operator. Let `x[i] = newDelayMinutes[i] - slackMinutes[i]`:

```text
S[i] = prefix_sum(x)[i]
M[i] = min(0, prefix_min(S)[i])
D[i] = S[i] - M[i]
```

**PROPOSED P2: first stage using expanded-element arithmetic.** This is not
accepted today; alternatively, store a `netDelayMinutes` property first and
sum that direct property with the current implementation.

```gql
MATCH p = (origin:BBStop {id: 'BB-J1-0'})-[:BB_LEG*1..8]->(destination:BBStop {id: 'BB-J1-3'})
WHERE all(rel IN relationships(p) WHERE rel.journey = 'BB-J1')
RETURN p,
       position(e) AS position,
       sum(e.newDelayMinutes - e.slackMinutes) OVER EDGES e ALONG PATH p (
         PARTITION BY p
         ORDER BY position(e)
         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
       ) AS netPrefixMinutes
```

Materialize these occurrence rows before a second, row-based prefix `min` over
`netPrefixMinutes`, partitioned by itinerary and ordered by position. Include
zero in that minimum, then subtract it from `netPrefixMinutes`. Window `min`
and automatic composition of these stages are extensions; today the client
can perform the second stage. Keep prefix values per occurrence rather than
storing path-dependent values on a shared physical port node.

Missed departures, carrier timetables, queueing, rerouting, and capacity-limited
transfers require additional state or simulation. The paper's proposed
path-scoped pattern frames could expose adjacent legs at a handoff, but do not
by themselves implement a propagation recurrence or construct a new itinerary.

## Implementation priorities and limits

1. Demonstrate S1-S4 with existing path sums, explicit preprocessing and
   postprocessing, expected values, and one row per occurrence.
2. Add native `product` and expanded-element expressions for ownership,
   revenue, and dependency calculations. Define zero/null and precision rules.
3. Add `min`, `max`, `lag`, and staged window composition for delay recovery and
   temporal changes. Keep business aggregation across paths explicit.
4. Explore the paper's path-scoped frames for handoffs and local ownership
   motifs after defining occurrence binding and result multiplicity.

The contribution is the declarative, inspectable value **at each position**,
rather than just one final path total. This is consistent with the
[expressivity note](ANALYTICS_EXPRESSIVITY.md): windows compose analyses over
matched paths but do not replace traversal or general simulation.

The current evaluator materializes the expanded rows and rescans frames for
each result. A prefix frame can therefore take quadratic work in path length;
path enumeration can dominate before windowing even starts. Linear prefix
accumulators and shared frame evaluation are optimization opportunities, not
measured performance claims.

## Sources and implementation references

- Supplied draft: Vrnoc and Tommasini, *From Path Finding to Path Analytics:
  Window Functions over Property Graphs*, Section 3.5 and Listings 27-36.
  References above describe the attached draft, not a verified publication.
- [Neo4j logarithmic functions](https://neo4j.com/docs/cypher-manual/current/functions/mathematical-logarithmic/)
  documents natural `log` and `exp` used in preprocessing and postprocessing.
- [OFAC FAQ 401](https://ofac.treasury.gov/faqs/401) distinguishes sanctions
  blocking rules from the illustrative economic-interest products.
- [Playground parser](../services/playground/src/shared/parser.ts),
  [path rewrite/projector](../services/playground/src/shared/rewrite.ts),
  [Java evaluator](../services/neo4j/src/main/java/apoc/WindowFunctionProcedure.java),
  and [SQLite backend](../services/playground/src/server/backends/sqliteBackend.ts)
  establish the current support boundaries.
