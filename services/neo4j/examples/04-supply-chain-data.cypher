// Synthetic domain data. See docs/SUPPLY_CHAIN_EXPOSURE.md.
// MERGE makes startup and manual reloads repeatable without duplicating paths.
MERGE (s:Company {id: 'SUPPLIER'})
MERGE (m:Company {id: 'MANUFACTURER'})
MERGE (r:Company {id: 'RETAILER'})
MERGE (s)-[sm1:SUPPLIES {asOf: date('2026-10-01')}]->(m)
SET sm1.dependency = 0.8, sm1.logDependency = log(0.8)
MERGE (m)-[mr1:SUPPLIES {asOf: date('2026-10-01')}]->(r)
SET mr1.dependency = 0.5, mr1.logDependency = log(0.5)
MERGE (s)-[sm2:SUPPLIES {asOf: date('2026-10-15')}]->(m)
SET sm2.dependency = 0.8, sm2.logDependency = log(0.8)
MERGE (m)-[mr2:SUPPLIES {asOf: date('2026-10-15')}]->(r)
SET mr2.dependency = 0.75, mr2.logDependency = log(0.75);
