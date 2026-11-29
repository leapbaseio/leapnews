-- Original Fieldnotes fixtures. Each installation applies this set once.
CREATE TABLE IF NOT EXISTS fixture_runs (id TEXT PRIMARY KEY);

INSERT OR IGNORE INTO issues (id,subject,preheader,content,theme,audience_id,template_id,created_at,updated_at)
SELECT 'issue-shelf', 'A shelf for the everyday', 'A few notes about the things we keep visible.', '{"eyebrow":"Field report · 02","title":"A shelf for the everyday","deck":"A few notes about the things we keep visible.","blocks":[{"id":"shelf-opening","kind":"text","text":"A small shelf is a form of editing. Every object has to earn both the space it takes and the shadow it casts."},{"id":"shelf-list","kind":"list","text":"A folded rule\nA shallow dish\nAn old spool of blue thread"},{"id":"shelf-rule","kind":"divider","text":""},{"id":"shelf-close","kind":"text","text":"Next time you pass a shelf, look first for the object out of place."}]}', '{"paper":"#e9ede5","surface":"#fcfdf9","ink":"#263425","accent":"#465e47","font":"sans","width":610,"titleSize":46,"titleWeight":700,"padding":38}', 'fieldnotes-readers', 'field-report', '2030-04-15T09:00:00.000Z', '2030-04-15T09:00:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM fixture_runs WHERE id = 'fieldnotes-v1');

INSERT OR IGNORE INTO issues (id,subject,preheader,content,theme,audience_id,template_id,created_at,updated_at)
SELECT 'issue-print-table', 'The printmaker’s table', 'What a studio keeps within arm’s reach says a lot about the work.', '{"eyebrow":"Objects in use · 01","title":"The printmaker’s table","deck":"What a studio keeps within arm’s reach says a lot about the work.","blocks":[{"id":"table-proofs","kind":"image","text":"Proofs from a working table, still in progress.","url":"/images/print-table.jpg","alt":"An ink roller on layered orange and lilac print proofs"},{"id":"table-greeting","kind":"text","text":"Hello {{first_name | friend}},\n\nAt the end of a printing session, the most honest record is still on the table. A roller rests across color tests. The corners show where a sheet was held steady. Even the scraps tell you how the next decision was made."},{"id":"table-heading","kind":"heading","text":"What stays on the table","preset":"heading"},{"id":"table-observation","kind":"text","text":"On the left are the tools that do the same job every day. On the right are the pieces that are still up for debate. The space in the middle is the part worth protecting: it is where another arrangement becomes possible."},{"id":"table-rule","kind":"divider","text":""},{"id":"table-signoff","kind":"text","text":"Until the next edition,\n\n— The Fieldnotes"}]}', '{"paper":"#f2eadb","surface":"#fffaf0","ink":"#29271f","accent":"#8e482d","font":"serif","width":640,"titleSize":55,"bodySize":17,"radius":3,"padding":42,"spacing":23}', 'fieldnotes-readers', 'letterpress', '2030-04-15T09:00:00.000Z', '2030-04-15T09:00:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM fixture_runs WHERE id = 'fieldnotes-v1');

INSERT OR IGNORE INTO members (id,audience_id,email,first_name,last_name,status,source,evidence,consent_at,withdrawn_at,unsubscribe_token,created_at,last_confirmation_at,confirmation_count)
SELECT 'sample-mira', 'fieldnotes-readers', 'mira@example.test', 'Mira', 'Kane', 'subscribed', 'signup', 'Confirmed original Fieldnotes signup.', '2030-03-19T11:00:00.000Z', NULL, 'fixture-optout-mira', '2030-03-19T11:00:00.000Z', NULL, 0 WHERE NOT EXISTS (SELECT 1 FROM fixture_runs WHERE id = 'fieldnotes-v1');

INSERT OR IGNORE INTO members (id,audience_id,email,first_name,last_name,status,source,evidence,consent_at,withdrawn_at,unsubscribe_token,created_at,last_confirmation_at,confirmation_count)
SELECT 'sample-theo', 'fieldnotes-readers', 'theo@example.test', 'Theo', 'Iqbal', 'subscribed', 'event-card', 'Signed consent card at the spring print show.', '2030-03-19T11:00:00.000Z', NULL, 'fixture-optout-theo', '2030-03-19T11:00:00.000Z', NULL, 0 WHERE NOT EXISTS (SELECT 1 FROM fixture_runs WHERE id = 'fieldnotes-v1');

INSERT OR IGNORE INTO members (id,audience_id,email,first_name,last_name,status,source,evidence,consent_at,withdrawn_at,unsubscribe_token,created_at,last_confirmation_at,confirmation_count)
SELECT 'sample-eli', 'fieldnotes-readers', 'eli@example.test', 'Eli', 'Mora', 'subscribed', 'signup', 'Confirmed original Fieldnotes signup.', '2030-03-19T11:00:00.000Z', NULL, 'fixture-optout-eli', '2030-03-19T11:00:00.000Z', NULL, 0 WHERE NOT EXISTS (SELECT 1 FROM fixture_runs WHERE id = 'fieldnotes-v1');

INSERT OR IGNORE INTO members (id,audience_id,email,first_name,last_name,status,source,evidence,consent_at,withdrawn_at,unsubscribe_token,created_at,last_confirmation_at,confirmation_count)
SELECT 'sample-rory', 'fieldnotes-readers', 'rory@example.test', 'Rory', 'Park', 'pending', 'manual', '', NULL, NULL, 'fixture-optout-rory', '2030-03-19T11:00:00.000Z', NULL, 0 WHERE NOT EXISTS (SELECT 1 FROM fixture_runs WHERE id = 'fieldnotes-v1');

INSERT OR IGNORE INTO members (id,audience_id,email,first_name,last_name,status,source,evidence,consent_at,withdrawn_at,unsubscribe_token,created_at,last_confirmation_at,confirmation_count)
SELECT 'sample-jo', 'fieldnotes-readers', 'jo@example.test', 'Jo', 'Bell', 'pending', 'signup-pending', '', NULL, NULL, 'fixture-optout-jo', '2030-03-19T11:00:00.000Z', '2030-04-13T08:00:00.000Z', 1 WHERE NOT EXISTS (SELECT 1 FROM fixture_runs WHERE id = 'fieldnotes-v1');

INSERT OR IGNORE INTO members (id,audience_id,email,first_name,last_name,status,source,evidence,consent_at,withdrawn_at,unsubscribe_token,created_at,last_confirmation_at,confirmation_count)
SELECT 'sample-kit', 'fieldnotes-readers', 'withdrawn@example.test', 'Kit', 'Holt', 'unsubscribed', 'signup', 'Confirmed original Fieldnotes signup.', '2030-03-19T11:00:00.000Z', '2030-04-01T15:30:00.000Z', 'fixture-optout-kit', '2030-03-19T11:00:00.000Z', NULL, 0 WHERE NOT EXISTS (SELECT 1 FROM fixture_runs WHERE id = 'fieldnotes-v1');

INSERT OR IGNORE INTO members (id,audience_id,email,first_name,last_name,status,source,evidence,consent_at,withdrawn_at,unsubscribe_token,created_at,last_confirmation_at,confirmation_count)
SELECT 'sample-devon', 'fieldnotes-readers', 'devon@example.test', 'Devon', 'Chen', 'bounced', 'signup', 'Confirmed original Fieldnotes signup.', '2030-03-19T11:00:00.000Z', '2030-04-01T15:30:00.000Z', 'fixture-optout-devon', '2030-03-19T11:00:00.000Z', NULL, 0 WHERE NOT EXISTS (SELECT 1 FROM fixture_runs WHERE id = 'fieldnotes-v1');

INSERT OR IGNORE INTO list_optouts (audience_id,email,created_at,reason)
SELECT 'fieldnotes-readers', 'withdrawn@example.test', '2030-04-01T15:30:00.000Z', 'unsubscribe' WHERE NOT EXISTS (SELECT 1 FROM fixture_runs WHERE id = 'fieldnotes-v1');

INSERT OR IGNORE INTO suppressions (email,reason,created_at)
SELECT 'devon@example.test', 'hard-bounce', '2030-04-01T15:30:00.000Z' WHERE NOT EXISTS (SELECT 1 FROM fixture_runs WHERE id = 'fieldnotes-v1');

INSERT OR IGNORE INTO fixture_runs VALUES ('fieldnotes-v1');
