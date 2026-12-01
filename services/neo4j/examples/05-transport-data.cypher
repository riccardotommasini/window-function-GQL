// Synthetic domain data. See docs/TRANSPORT_DELAY.md.
// MERGE makes startup and manual reloads repeatable without duplicating paths.
MERGE (stop0:TransportStop {id: 'JOURNEY-1-0'})
MERGE (stop1:TransportStop {id: 'JOURNEY-1-1'})
MERGE (stop2:TransportStop {id: 'JOURNEY-1-2'})
MERGE (stop3:TransportStop {id: 'JOURNEY-1-3'})
MERGE (stop0)-[leg0:TRANSPORT_LEG {journey: 'JOURNEY-1'}]->(stop1)
SET leg0.mode = 'ship', leg0.newDelayMinutes = 240, leg0.slackMinutes = 0
MERGE (stop1)-[leg1:TRANSPORT_LEG {journey: 'JOURNEY-1'}]->(stop2)
SET leg1.mode = 'truck', leg1.newDelayMinutes = 30, leg1.slackMinutes = 180
MERGE (stop2)-[leg2:TRANSPORT_LEG {journey: 'JOURNEY-1'}]->(stop3)
SET leg2.mode = 'truck', leg2.newDelayMinutes = 0, leg2.slackMinutes = 60;
