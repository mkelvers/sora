-- AnimeParadise and AllManga are no longer stream providers; drop what was
-- stored about them. AnimeParadise went down, and AllManga asks for a captcha
-- before it gives out a stream.
DELETE FROM "provider_mapping" WHERE "provider" IN ('animeparadise', 'allmanga');--> statement-breakpoint
DELETE FROM "provider_episodes" WHERE "provider" IN ('animeparadise', 'allmanga');
