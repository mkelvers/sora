CREATE TABLE "dub_transcription" (
	"attempted_at" timestamp with time zone NOT NULL,
	"episode" integer NOT NULL,
	"failures" smallint DEFAULT 0 NOT NULL,
	"outcome" text NOT NULL,
	"series_id" text NOT NULL,
	CONSTRAINT "dub_transcription_series_id_episode_pk" PRIMARY KEY("series_id","episode"),
	CONSTRAINT "dub_transcription_outcome_check" CHECK ("dub_transcription"."outcome" in ('retimed', 'unmatched', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "dub_transcription" ADD CONSTRAINT "dub_transcription_series_id_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."series"("id") ON DELETE cascade ON UPDATE no action;