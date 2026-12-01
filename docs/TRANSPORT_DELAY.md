# Transport Delay

Synthetic examples for exploring path windows; these are not validated business models.

- [Executable queries](../services/playground/examples/transport.yaml)
- [Repeatable dataset](../services/neo4j/examples/05-transport-data.cypher)
- [Execution contract and capabilities](DOMAIN_USE_CASES.md)

The setup snippets below use `CREATE` for an empty scratch database. For the
playground, load the linked `MERGE` seed instead, as described in the
[startup instructions](../README.md#run-the-domain-playground-examples).
Queries marked **SUPPORTED** run with APOC or plain Cypher; **PROPOSED** queries
illustrate extensions that the current parser rejects.

**Business question.** Where was delay introduced, how much survives subsequent
buffers, and which downstream arrivals or transfers become late?

Model event occurrences as nodes and transport legs as edges. Repeated visits
to the same port must use distinct event occurrences. A path represents one
shipment itinerary, including transfers between carriers or transport modes.
Select an itinerary and enforce temporal continuity before applying windows;
graph connectivity alone does not establish a feasible journey.

**Sample data (Cypher setup; one itinerary):**

```cypher
CREATE (a:TransportStop {id: 'JOURNEY-1-0'}),
       (b:TransportStop {id: 'JOURNEY-1-1'}),
       (c:TransportStop {id: 'JOURNEY-1-2'}),
       (d:TransportStop {id: 'JOURNEY-1-3'}),
       (a)-[:TRANSPORT_LEG {journey: 'JOURNEY-1', mode: 'ship',
                    newDelayMinutes: 240, slackMinutes: 0}]->(b),
       (b)-[:TRANSPORT_LEG {journey: 'JOURNEY-1', mode: 'truck',
                    newDelayMinutes: 30, slackMinutes: 180}]->(c),
       (c)-[:TRANSPORT_LEG {journey: 'JOURNEY-1', mode: 'truck',
                    newDelayMinutes: 0, slackMinutes: 60}]->(d);
```

**SUPPORTED S4: cumulative newly introduced delay, before buffer recovery.**

```gql
MATCH p = (origin:TransportStop {id: 'JOURNEY-1-0'})-[:TRANSPORT_LEG*1..8]->(destination:TransportStop {id: 'JOURNEY-1-3'})
WHERE all(rel IN relationships(p) WHERE rel.journey = 'JOURNEY-1')
RETURN p,
       position(e) AS position,
       e.mode AS mode,
       e.newDelayMinutes AS newDelayMinutes,
       e.slackMinutes AS slackMinutes,
       sum(e.newDelayMinutes) OVER EDGES e ALONG PATH p (
         PARTITION BY matchnum(e)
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
MATCH p = (origin:TransportStop {id: 'JOURNEY-1-0'})-[:TRANSPORT_LEG*1..8]->(destination:TransportStop {id: 'JOURNEY-1-3'})
WHERE all(rel IN relationships(p) WHERE rel.journey = 'JOURNEY-1')
RETURN p,
       position(e) AS position,
       sum(e.newDelayMinutes - e.slackMinutes) OVER EDGES e ALONG PATH p (
         PARTITION BY matchnum(e)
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
