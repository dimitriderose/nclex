-- Email addresses and the exam's pass prediction are no longer audited.
UPDATE audit_log SET metadata = metadata - 'email' - 'passPrediction'
WHERE jsonb_exists_any(metadata, ARRAY['email', 'passPrediction']);

-- A built-in case's row held the topic as the student typed it.
UPDATE audit_log SET metadata = metadata - 'topic'
WHERE event_type = 'NGN_CASE_GENERATED' AND metadata->>'source' = 'template';

-- A page address could end in the token of an emailed link.
UPDATE audit_log
SET metadata = jsonb_set(metadata, '{url}', to_jsonb(split_part(split_part(metadata->>'url', '#', 1), '?', 1)))
WHERE event_type = 'CLIENT_ERROR' AND (strpos(metadata->>'url', '#') > 0 OR strpos(metadata->>'url', '?') > 0);

-- Deleted bookmarks and highlights keep only the row, which tells other devices of the deletion.
UPDATE bookmarks SET label = NULL WHERE deleted_at IS NOT NULL;
UPDATE highlights SET text = '', note = NULL WHERE deleted_at IS NOT NULL;

-- There is no pass prediction.
ALTER TABLE exam_sessions DROP COLUMN pass_prediction, DROP COLUMN confidence_level;
