-- Timeline shifts gained a rate, how much faster one encode runs than the
-- other. Every stored shift was found at one speed, so it gets rate 0; a
-- shift that already has a rate keeps it.
UPDATE "subtitle_refinement"
SET "shifts" = (
	SELECT jsonb_agg('{"rate": 0}'::jsonb || "shift" ORDER BY "position")
	FROM jsonb_array_elements("shifts") WITH ORDINALITY AS "piece"("shift", "position")
)
WHERE jsonb_typeof("shifts") = 'array' AND jsonb_array_length("shifts") > 0;
