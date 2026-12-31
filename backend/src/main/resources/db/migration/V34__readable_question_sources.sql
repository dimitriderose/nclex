-- Saved source lines that show a stored key, such as "fda_labels/fda_labels:warfarin", rewritten as
-- ContentCatalogue.tidySource does for new questions.
CREATE FUNCTION tidy_source(line text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT regexp_replace(
        regexp_replace(
            regexp_replace(
                regexp_replace(
                    regexp_replace(
                        regexp_replace(
                            regexp_replace(line, '\] *(?=\[ *source:)', ']; ', 'gi'),
                            '\[ *source: *([^][]*)\]', '\1', 'gi'),
                        '(fda_labels/)?fda_labels: *', 'FDA label: ', 'gi'),
                    '(medlineplus/)?medlineplus: *', 'MedlinePlus: ', 'gi'),
                '(rxnorm/)?rxnorm: *', 'RxNorm: ', 'gi'),
            '\yfda_labels\y', 'FDA label', 'gi'),
        '^\s+|\s+$', '', 'g')
$$;

UPDATE generated_questions
SET source = left(tidy_source(source), 255)
WHERE source <> left(tidy_source(source), 255);

-- Flags and flashcards keep their own copy.
UPDATE flagged_questions
SET question = jsonb_set(question, '{source}', to_jsonb(tidy_source(question ->> 'source')))
WHERE question ->> 'source' <> tidy_source(question ->> 'source');

DROP FUNCTION tidy_source(text);
