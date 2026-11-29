UPDATE inactivity_asks AS a
SET status='excluded'
WHERE a.status='waiting'
  AND EXISTS (SELECT 1 FROM delivery_jobs j WHERE j.id='inactivity-'||a.issue_id AND j.status='done')
  AND NOT EXISTS (SELECT 1 FROM delivery_jobs j WHERE j.id='delivery-'||a.delivery_id AND j.status='queued')
  AND NOT EXISTS (SELECT 1 FROM provider_events e WHERE e.delivery_id=a.delivery_id AND e.type='delivered');
