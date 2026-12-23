-- A readiness score is now shown only after 50 answers across 3 of the eight NCLEX categories; 0 means none yet.
-- topic_scores may still hold free-form data from old clients, so only numeric totals are counted.
UPDATE user_stats u
SET readiness_score = 0
WHERE u.readiness_score <> 0
  AND NOT (
    SELECT COALESCE(SUM(t.total), 0) >= 50 AND COUNT(*) FILTER (WHERE t.total > 0) >= 3
    FROM (
        SELECT CASE WHEN jsonb_typeof(u.topic_scores -> c.name -> 'total') = 'number'
                    THEN (u.topic_scores -> c.name ->> 'total')::numeric END AS total
        FROM (VALUES
            ('Management of Care'),
            ('Safety and Infection Control'),
            ('Health Promotion and Maintenance'),
            ('Psychosocial Integrity'),
            ('Basic Care and Comfort'),
            ('Pharmacological and Parenteral Therapies'),
            ('Reduction of Risk Potential'),
            ('Physiological Adaptation')
        ) AS c(name)
    ) t
);
