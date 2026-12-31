-- Andexxa (andexanet alfa) has not been sold in the US since December 22, 2025.
-- As after an admin's pull, flashcards made from these rationales are also left out of review. Their hash is
-- hashRationale's: the rationale with its white space collapsed.
WITH pulled AS (
    UPDATE generated_questions SET pulled_at = now()
    WHERE pulled_at IS NULL
      AND concat_ws(' ', stem, options::text, rationale) ~* 'andexanet|andexxa'
    RETURNING rationale
)
INSERT INTO withdrawn_rationales (rationale_hash)
SELECT encode(sha256(convert_to(btrim(regexp_replace(rationale, '[\s\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+', ' ', 'g')), 'UTF8')), 'hex')
FROM pulled
ON CONFLICT DO NOTHING;
