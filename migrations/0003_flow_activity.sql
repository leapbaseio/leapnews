CREATE INDEX flow_activity_enrollment_steps ON flow_activity(flow_id, enrollment_id, step_id)
WHERE step_id IS NOT NULL;
