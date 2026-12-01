// Synthetic domain data. See docs/OWNERSHIP_EXPOSURE.md.
// MERGE makes startup and manual reloads repeatable without duplicating paths.
MERGE (a:Company {id: 'COMPANY-A'})
SET a.country = 'US', a.revenueUsd = 100000000
MERGE (b:Company {id: 'COMPANY-B'})
SET b.country = 'GB'
MERGE (c:Company {id: 'COMPANY-C'})
SET c.country = 'RU', c.screeningFlag = true
MERGE (a)-[ab:OWNS]->(b)
SET ab.share = 0.15, ab.logShare = log(0.15)
MERGE (b)-[bc:OWNS]->(c)
SET bc.share = 0.30, bc.logShare = log(0.30)
MERGE (a)-[revenueAB:REVENUE_FROM]->(b)
SET revenueAB.revenueShare = 0.20, revenueAB.logRevenueShare = log(0.20)
MERGE (b)-[revenueBC:REVENUE_FROM]->(c)
SET revenueBC.revenueShare = 0.40, revenueBC.logRevenueShare = log(0.40);
