-- Skip detection took an ending song played over the story for the credits,
-- wherever in the episode it played, and never looked again. Rows whose ending
-- is over before 12 minutes, half an ordinary episode, are forgotten, so the
-- next play of their episode looks again.
DELETE FROM "skip_detection"
WHERE "ending_end" < 720;
