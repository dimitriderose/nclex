-- V32 took some drugs from source lines that carry the label's full name. DrugRotation counts by exact
-- catalogue name, so each known value is listed; a prefix rule could cut a combination down to one drug.
UPDATE generated_questions q
SET drug = names.new
FROM (VALUES
    ('doxorubicin hydrochloride injection', 'doxorubicin'),
    ('doxycycline hyclate', 'doxycycline'),
    ('methylergonovine maleate', 'methylergonovine'),
    ('metoprolol tartrate', 'metoprolol'),
    ('mycophenolate mofetil', 'mycophenolate'),
    ('potassium chloride extended-release tablets', 'potassium chloride'),
    ('tacrolimus extended-release capsules', 'tacrolimus')
) AS names(old, new)
WHERE q.drug = names.old;

UPDATE generated_questions
SET drug = 'captopril'
WHERE drug IS NULL AND source ILIKE 'FDA drug label: captopril%';

-- V34 left some sources naming the label twice, such as "FDA label: mannitol (FDA label: mannitol)".
-- A bracket that names another drug is kept.
CREATE FUNCTION drop_repeated_label(line text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN starts_with(lower(m[1]), lower(m[3])) THEN replace(line, m[2], '') ELSE line END
    FROM regexp_match(line, 'FDA (?:drug )?label: ([^][;(),:]+)( \(FDA label: ([^][;(),:]+)\))', 'i') AS m
$$;

UPDATE generated_questions
SET source = drop_repeated_label(source)
WHERE source <> drop_repeated_label(source);

-- Flags and flashcards keep their own copy.
UPDATE flagged_questions
SET question = jsonb_set(question, '{source}', to_jsonb(drop_repeated_label(question ->> 'source')))
WHERE question ->> 'source' <> drop_repeated_label(question ->> 'source');

DROP FUNCTION drop_repeated_label(text);
