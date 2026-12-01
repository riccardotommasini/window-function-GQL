# Graph Analytics and Window-Function Expressivity

## Scope

This note describes which graph analytics are already expressible with graph
pattern matching and ordinary aggregation, what the window functions in this
repository add, and which algorithms still require an iteration mechanism.

The playground accepts a GQL-like window syntax and rewrites it to the
`apoc.window.*` procedures. References to GQL/Cypher below mean the graph
matching, aggregation, subquery, and path constructs available in the target
Neo4j environment; they do not imply that the window syntax implemented here is
already native Neo4j syntax.

## Main Expressivity Claim

The window functions primarily add **declarative expressivity and
composability**, not general computational power.

Ordinary aggregation reduces the cardinality of a binding table:

```gql
MATCH (u)-[e]->(v)
RETURN v, sum(e.weight) AS inStrength
```

The result has one row per `v`. A window aggregate instead annotates the
original bindings:

```gql
MATCH (u)-[e]->(v)
RETURN u,
       e,
       v,
       sum(e.weight) OVER (
         PARTITION BY v
         ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
       ) AS inStrength
```

The result retains every `(u, e, v)` binding and adds the partition total to
each row. Without a window, the same result generally requires a subquery or a
second match that joins the aggregate back to the original bindings.

Partition-relative ordering, row-relative frames, frame exclusions, and
path-element annotation are the areas where the new syntax provides the
largest improvement.

## Analytics Matrix

The performance column contains hypotheses to test, not measured results. A
planner-integrated window operator could share partition and frame work in ways
the current prototype does not yet implement. In particular, the prototype
materializes the input and rescans a frame for every output row.

| Analytic | Expressible without windows? | Contribution of windows | Performance hypothesis |
| --- | --- | --- | --- |
| In-degree, out-degree | Yes, with pattern matching and `count` or `sum(1)` | Retain and annotate every incident edge or neighbor | **Possible gain:** avoid aggregating and then joining degree back to each edge. The current full-frame `sum(1)` may regress on high-degree nodes because it rescans the partition. |
| Weighted degree or strength | Yes, with grouped `sum` | Make the node total available on every contributing edge | **Possible gain:** one partition pass could replace an aggregate plus rematch/join. Requires a shared full-partition sum implementation. |
| Common-neighbor count | Yes, by matching common-neighbor motifs and counting | Retain each common-neighbor witness alongside the count | **Possible gain:** reuse already-bound witness rows instead of rematching them after aggregation. Common-neighbor enumeration may still dominate. |
| Triangle and wedge counts | Yes, by matching motifs and aggregating | Add per-node or per-edge motif totals without a join-back | **Limited gain:** a window may remove the join-back, but motif enumeration and deduplication are likely to dominate execution time. |
| Jaccard similarity | Yes, with common-neighbor and degree aggregates | Simplify access to partition totals used in normalization | **Possible gain:** fewer intermediate joins and degree lookups. Multiple partition totals must be shareable for the strongest benefit. |
| Adamic-Adar and resource-allocation scores | Yes, with degree-weighted common-neighbor contributions | Simplify contribution annotation and partitioned summation | **Possible gain:** compute weighted contributions once and reuse them; degree calculation and motif enumeration remain significant. |
| Local clustering coefficient | Yes, from triangle and degree aggregates | Reduce intermediate joins; multiple metrics are still needed | **Limited gain:** fewer rematches are possible, but triangle enumeration usually remains the expensive stage. |
| Random-walk transition probabilities | Yes, by aggregating source weight and joining it to edges | Keep the source total on every outgoing edge | **Strong candidate:** an optimized partition total can eliminate a group-and-join normalization stage and run in `O(E)`. |
| One PageRank, HITS, Katz, or eigenvector step | Yes, by grouping messages by destination | Express the message-reduction step without collapsing message rows | **Strong candidate for a specialized operator:** destination reduction can be `O(E)`. The current implementation instead approaches `O(Σ_v indegree(v)^2)` for full frames. |
| Complete PageRank, HITS, Katz, or eigenvector centrality | Not as a convergent single query in this implementation | Windows do not add iteration or convergence control | **No inherent end-to-end gain:** repeated materialization may be slower than a dedicated iterative operator that keeps score vectors in memory. |
| Top-k neighbors per node | Yes, through correlated subqueries or peer comparisons | `rank()` and `row_number()` make partitioned ordering direct | **Likely gain:** sort each neighborhood once rather than repeatedly counting or comparing peers. A bounded top-k implementation could avoid a complete sort. |
| Cohort or community ranking | Yes, but often with cumbersome query rewrites | Direct partitioned ranking with explicit tie semantics | **Likely gain:** one partition sort can replace correlated self-comparisons, especially for large cohorts. |
| Running and rolling totals | Yes, by self-matching rows that satisfy an order/range predicate | Direct `ROWS`, `RANGE`, and `GROUPS` frame semantics | **Strong candidate with incremental frames:** prefix sums or sliding accumulators can reduce repeated range joins toward `O(n)` or `O(n log n)`. The prototype currently rescans frames. |
| Leave-one-out and peer-excluded statistics | Yes, with explicit filters and subqueries | Direct `EXCLUDE CURRENT ROW`, `GROUP`, and `TIES` semantics | **Possible gain:** derive exclusions from a shared partition total rather than re-aggregating peers for every row. |
| Total cost of a path | Yes, by reducing all relationships in the path | Little additional expressivity | **Little expected gain:** a direct path reduction is already linear in path length, and path enumeration normally dominates. |
| Prefix cost at every path position | Yes, but requires path-list slicing, expansion, and reduction | `ALONG PATH` directly annotates every edge or node position | **Strong candidate:** a prefix accumulator can compute all positions in `O(path length)` instead of repeatedly reducing prefixes. The prototype currently performs quadratic frame work. |
| Reachability and shortest paths | Yes, with quantified paths and path selectors | Windows can rank returned paths but do not perform traversal | **Little traversal gain:** path search dominates; windows only post-process paths that were already found. |
| Connected-component membership and reachability | Yes, with quantified paths and reachability matching | Windows do not add traversal | **Little direct gain:** component discovery is governed by traversal and duplicate elimination rather than window evaluation. |
| Label propagation, k-core, or Louvain | Individual steps may be expressible | Complete algorithms still need repeated state transitions | **Possible superstep gain only:** partitioned reductions may accelerate one step, but state management, convergence, and repeated graph scans remain. |

For many rows in the table, "expressible without windows" means expressible
through a less direct combination of aggregation, subqueries, rematching, or
self-joins. It does not mean the window form has no practical value.

## Useful Window Patterns

### Degree and weighted degree

A row per incoming edge can carry the destination's complete incoming weight:

```gql
MATCH (u)-[e:LINKS_TO]->(v)
RETURN u,
       v,
       e.weight AS weight,
       sum(e.weight) OVER (
         PARTITION BY v
         ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
       ) AS weightedInDegree
```

Unweighted degree can be represented as `sum(1)` with the currently supported
functions. Because window functions preserve cardinality, use a later
`DISTINCT`, grouping step, or subquery when the desired final result is one row
per node.

### Top-k neighbors

```gql
MATCH (u)-[e:LINKS_TO]->(v)
RETURN u,
       v,
       e.weight AS weight,
       rank() OVER (
         PARTITION BY u
         ORDER BY e.weight DESC
       ) AS neighborRank
```

A subsequent query part can retain `neighborRank <= k`. `rank()` includes all
ties at a boundary; `row_number()` produces at most `k` rows and needs a unique
tie-breaker when the selected rows must be deterministic.

### Temporal moving totals

```gql
MATCH (account)-[t:TRANSFER]->()
RETURN account,
       t.timestamp AS timestamp,
       t.amount AS amount,
       sum(t.amount) OVER (
         PARTITION BY account
         ORDER BY t.timestamp
         RANGE BETWEEN duration('P7D') PRECEDING AND CURRENT ROW
       ) AS trailingSevenDayAmount
```

This can be emulated without a window by matching every transfer to the
transfers in its preceding seven-day interval. The frame syntax represents
that row-relative relationship directly.

### Cumulative path metrics

```gql
MATCH p = (source)-[:LINKS_TO*1..5]->(target)
RETURN source,
       target,
       position(e) AS position,
       e.cost AS cost,
       sum(e.cost) OVER EDGES e ALONG PATH p (
         PARTITION BY p
         ORDER BY position(e)
         ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
       ) AS cumulativeCost
```

Base path aggregation readily computes one total for `p`. The window form
instead produces the prefix value at every path element.

## PageRank and Other Message-Passing Analytics

The reduction at the center of one PageRank iteration is a natural window:

```gql
sum(contribution) OVER (
  PARTITION BY target
  ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING
) AS inboundMass
```

For an edge `source -> target`:

```text
contribution = previousRank(source) / outDegree(source)
```

After collapsing the repeated destination rows, the next score is:

```text
nextRank(target) =
  (1 - damping) / nodeCount
  + damping * (inboundMass(target) + danglingMass / nodeCount)
```

Graph matching plus grouped aggregation could already compute this single
superstep. The window makes the message rows and their destination aggregate
available together.

The window does **not** provide:

- initialization of the complete rank vector
- feedback of `nextRank` into the next superstep
- dangling-node bookkeeping across iterations
- a convergence test
- a maximum-iteration guard
- mutable analytic state

The same distinction applies to HITS, Katz centrality, eigenvector centrality,
graph convolution, and other neighborhood message-passing computations: the
window is a useful superstep kernel, not the iterative algorithm.

## CTEs, `WITH`, and Iteration

An ordinary common table expression names or stages an intermediate table; it
does not iterate. A recursive CTE can provide feedback in database systems that
support it, but PageRank additionally requires a whole-vector aggregation
during every recursive step.

For the environments used by this repository:

- Cypher `WITH` pipes bindings forward and cannot refer recursively to its own
  output.
- Cypher 25 `NEXT` passes a complete intermediate table to the next query
  segment. It can make a fixed, manually unrolled sequence such as
  `rank0 -> rank1 -> rank2` easier to structure, but it is linear composition,
  not a convergence loop.
- `CALL` subqueries help stage and isolate computations, but a returning
  subquery executes for each incoming row rather than repeatedly transforming
  one global rank vector.
- SQLite supports recursive CTEs, but its recursive `SELECT` may not contain
  aggregate or window functions. The playground's SQLite backend therefore
  cannot put the partitioned PageRank sum directly in a recursive member.
- The playground currently rewrites exactly one window expression in the final
  projection. It does not rewrite a sequence of unrolled window supersteps.

For a complete iterative analytic, prefer one of these designs:

1. A client loop that invokes a single read-only superstep query, computes a
   convergence metric, and supplies the resulting vector to the next call.
2. A dedicated Java procedure that owns two score vectors and iterates until a
   tolerance or maximum iteration count is reached.
3. A fixed number of manually chained query/procedure stages for demonstrations
   on small graphs.

The dedicated procedure is the best fit for production use because it can
perform one edge reduction per iteration, maintain bulk-synchronous state, and
avoid repeatedly serializing the complete score vector.

## Current Prototype Boundaries

The current implementation supports:

- `sum`
- `rank`
- `row_number`
- scalar, node, relationship, and path partition keys
- `ROWS`, `RANGE`, and `GROUPS` frames
- path windows over nodes or edges

It is also subject to these boundaries:

- Procedures are read-only.
- The playground accepts exactly one window expression.
- Window output preserves input row cardinality.
- The generated APOC query collects the complete source binding table before
  invoking `apoc.window.runRows`.
- The current `sum` implementation scans the selected frame separately for
  every row. A full-partition sum over partition `P` therefore takes
  `O(|P|^2)` work rather than computing and sharing one partition total.

The last point is especially important for high-degree PageRank partitions.
Special-casing full-partition sums, adding prefix-sum strategies for compatible
frames, or implementing a dedicated destination-reduction operator would
improve the execution cost.

## Potential Extensions

The following functions would broaden the practical analytics supported by the
window model:

- `count`, including `count(*)`
- `avg`
- `min` and `max`
- `dense_rank`, `percent_rank`, and `ntile`
- `lag` and `lead`
- `first_value`, `last_value`, and `nth_value`

These additions would make more analytics concise, but they would not replace
the need for traversal, recursive state, or convergence control.

## References

- [Neo4j GQL conformance](https://neo4j.com/docs/cypher-manual/current/appendix/gql-conformance/)
- [Neo4j shortest-path patterns](https://neo4j.com/docs/cypher-manual/current/patterns/shortest-paths/)
- [Neo4j sequential queries with `NEXT`](https://neo4j.com/docs/cypher-manual/current/queries/composed-queries/sequential-queries/)
- [Neo4j `CALL` subqueries](https://neo4j.com/docs/cypher-manual/current/subqueries/call-subquery/index.html)
- [SQLite common table expressions](https://www.sqlite.org/lang_with.html)
- [Procedure implementation](../services/neo4j/src/main/java/apoc/WindowFunctionProcedure.java)
- [Playground parser](../services/playground/src/shared/parser.ts)
