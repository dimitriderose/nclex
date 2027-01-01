-- Flags made for missed questions lacked these, so Review showed "undefined" for the step.
-- What a flag already has is kept.
UPDATE flagged_questions f
SET question = jsonb_strip_nulls(jsonb_build_object(
        'ncjmmStep', q.ncjmm_step,
        'ncjmmValidated', CASE WHEN q.ncjmm_step IS NOT NULL THEN true END,
        'subtopic', q.subtopic,
        'source', q.source,
        'sourceKey', CASE WHEN q.source IS NOT NULL THEN q.topic END
    )) || f.question
FROM generated_questions q
WHERE f.question_id = q.id AND f.category = 'WRONG';
