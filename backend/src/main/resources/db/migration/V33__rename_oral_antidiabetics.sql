-- The class also holds injected drugs (liraglutide, semaglutide, tirzepatide). Answers find their sub-topic
-- through the question, so they follow. The name is matched as com.nclex.question.subtopicKey builds it.
UPDATE generated_questions
SET subtopic = 'Non-Insulin Diabetes Drugs'
WHERE btrim(regexp_replace(lower(subtopic), '[^a-z0-9]+', ' ', 'g')) = 'oral antidiabetics';
