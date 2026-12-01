# Domain Examples for Path Windows

The examples model ownership and revenue attribution, supply-chain failure
exposure, and delay accumulation across transport legs. All data is synthetic.
Each domain has its own query catalog, repeatable dataset, and explanation.

| Domain | Query catalog | Dataset | Explanation |
| --- | --- | --- | --- |
| Ownership and revenue | [ownership.yaml](../services/playground/examples/ownership.yaml) | [03-ownership-data.cypher](../services/neo4j/examples/03-ownership-data.cypher) | [Ownership and revenue exposure](OWNERSHIP_EXPOSURE.md) |
| Supply chain | [supply-chain.yaml](../services/playground/examples/supply-chain.yaml) | [04-supply-chain-data.cypher](../services/neo4j/examples/04-supply-chain-data.cypher) | [Supply-chain exposure](SUPPLY_CHAIN_EXPOSURE.md) |
| Transport | [transport.yaml](../services/playground/examples/transport.yaml) | [05-transport-data.cypher](../services/neo4j/examples/05-transport-data.cypher) | [Transport delay](TRANSPORT_DELAY.md) |

## Execution contract

The root [catalog](../services/playground/examples.yaml) contains the core
examples and lists the domain catalogs. **Reload** re-reads all listed files.
Neo4j startup loads each seed using `MERGE`; loading a domain seed twice does
not duplicate its paths. An external database must load the domain's seed
before executing its queries. See the [startup instructions](../README.md#run-the-domain-playground-examples).

The query editor accepts a GQL-like window extension over Cypher graph patterns;
it is not a full ISO GQL parser. Path queries run through APOC procedures or
plain Cypher rewrites. The SQLite backend supports binding windows only.
Window evaluation annotates matched path occurrences; traversal, cross-path
aggregation, business rules, and stateful simulation are separate computations.
The editor rejects data mutations, so load datasets outside the query editor.

## Capabilities and limits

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

Path queries retain `p` and expose zero-based `position(e)`. The examples use
`PARTITION BY matchnum(e)` so each incoming path binding is evaluated separately,
including repeated copies of the same path value. `PARTITION BY p` instead
combines equal path values. Snapshot identifiers can also appear in partition
keys. Resolve duplicate logical paths before aggregating exposure across paths.

The evaluator materializes expanded rows and rescans frames. A prefix frame
can require quadratic work in path length, and path enumeration can dominate
before windowing. These examples establish semantics, not performance claims.

## Implementation references

- [Graph analytics and window-function expressivity](ANALYTICS_EXPRESSIVITY.md)
- [Parser](../services/playground/src/shared/parser.ts) and [path projector](../services/playground/src/shared/rewrite.ts)
- [Plain Cypher translation](../services/playground/src/shared/cypherRewrite.ts)
- [Java evaluator](../services/neo4j/src/main/java/apoc/WindowFunctionProcedure.java)
- [Neo4j logarithmic functions](https://neo4j.com/docs/cypher-manual/current/functions/mathematical-logarithmic/) for preprocessing and postprocessing
