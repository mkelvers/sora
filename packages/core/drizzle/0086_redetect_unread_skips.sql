-- Skip detection read no audio from videos with an audio playlist per language
-- and stored them as looked at with nothing found, which the job never read
-- again. Rows with nothing found are forgotten, so the next play of their
-- episode looks again; episode markers look the same and go too, which only
-- has the look-ahead resolve those episodes once more.
DELETE FROM "skip_detection"
WHERE "opening_start" IS NULL
	AND "ending_start" IS NULL
	AND NOT "no_opening"
	AND "songs" > 0;
