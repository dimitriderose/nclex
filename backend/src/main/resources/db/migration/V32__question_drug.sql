-- The drug a generated pharmacology question was written about, so that the next one can go to a drug
-- with fewer. See DrugRotation.
ALTER TABLE generated_questions ADD COLUMN drug VARCHAR(255);

CREATE INDEX idx_generated_questions_drug ON generated_questions (drug);

-- Best effort for older rows, from a source line such as "rxnorm/rxnorm:insulin glargine" or
-- "FDA label: canagliflozin". The three names with a slash or brackets are listed, as those end any other name.
UPDATE generated_questions
SET drug = NULLIF(btrim(lower(substring(source FROM
    '(?i)(?:fda_labels:|rxnorm:|fda label:)\s*(sacubitril/valsartan|levodopa/carbidopa|rho\(d\) immune globulin|[^][,;()/|.]+)'
))), '')
WHERE source ~* '(fda_labels:|rxnorm:|fda label:)';
