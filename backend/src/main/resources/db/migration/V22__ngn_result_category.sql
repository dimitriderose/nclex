-- The Client Needs category a case result counts toward. NULL for results saved without one,
-- which are filed by their topic instead.
ALTER TABLE ngn_results ADD COLUMN category VARCHAR(100);
