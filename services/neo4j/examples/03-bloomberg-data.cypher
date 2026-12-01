// Synthetic Bloomberg use-case data, matching docs/BLOOMBERG_USE_CASES.md.
// MERGE keeps startup and manual reloads repeatable without duplicating paths.
MERGE (a:BBCompany {id: 'BB-A'})
SET a.country = 'US', a.revenueUsd = 100000000
MERGE (b:BBCompany {id: 'BB-B'})
SET b.country = 'GB'
MERGE (c:BBCompany {id: 'BB-C'})
SET c.country = 'RU', c.screeningFlag = true
MERGE (a)-[ab:BB_OWNS]->(b)
SET ab.share = 0.15, ab.logShare = log(0.15)
MERGE (b)-[bc:BB_OWNS]->(c)
SET bc.share = 0.30, bc.logShare = log(0.30)
MERGE (a)-[revenueAB:BB_REVENUE_FROM]->(b)
SET revenueAB.revenueShare = 0.20, revenueAB.logRevenueShare = log(0.20)
MERGE (b)-[revenueBC:BB_REVENUE_FROM]->(c)
SET revenueBC.revenueShare = 0.40, revenueBC.logRevenueShare = log(0.40)
MERGE (s:BBCompany {id: 'BB-S'})
MERGE (m:BBCompany {id: 'BB-M'})
MERGE (r:BBCompany {id: 'BB-R'})
MERGE (s)-[sm1:BB_SUPPLIES {asOf: date('2026-10-01')}]->(m)
SET sm1.dependency = 0.8, sm1.logDependency = log(0.8)
MERGE (m)-[mr1:BB_SUPPLIES {asOf: date('2026-10-01')}]->(r)
SET mr1.dependency = 0.5, mr1.logDependency = log(0.5)
MERGE (s)-[sm2:BB_SUPPLIES {asOf: date('2026-10-15')}]->(m)
SET sm2.dependency = 0.8, sm2.logDependency = log(0.8)
MERGE (m)-[mr2:BB_SUPPLIES {asOf: date('2026-10-15')}]->(r)
SET mr2.dependency = 0.75, mr2.logDependency = log(0.75)
MERGE (stop0:BBStop {id: 'BB-J1-0'})
MERGE (stop1:BBStop {id: 'BB-J1-1'})
MERGE (stop2:BBStop {id: 'BB-J1-2'})
MERGE (stop3:BBStop {id: 'BB-J1-3'})
MERGE (stop0)-[leg0:BB_LEG {journey: 'BB-J1'}]->(stop1)
SET leg0.mode = 'ship', leg0.newDelayMinutes = 240, leg0.slackMinutes = 0
MERGE (stop1)-[leg1:BB_LEG {journey: 'BB-J1'}]->(stop2)
SET leg1.mode = 'truck', leg1.newDelayMinutes = 30, leg1.slackMinutes = 180
MERGE (stop2)-[leg2:BB_LEG {journey: 'BB-J1'}]->(stop3)
SET leg2.mode = 'truck', leg2.newDelayMinutes = 0, leg2.slackMinutes = 60;
