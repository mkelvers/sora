CREATE TABLE "list" (
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"user_id" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "list_title" (
	"added_at" timestamp with time zone DEFAULT now() NOT NULL,
	"list_id" text NOT NULL,
	"series_id" text NOT NULL,
	CONSTRAINT "list_title_list_id_series_id_pk" PRIMARY KEY("list_id","series_id")
);
--> statement-breakpoint
ALTER TABLE "list_title" ADD CONSTRAINT "list_title_list_id_list_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."list"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "list_title" ADD CONSTRAINT "list_title_series_id_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "list_user_id_name_idx" ON "list" USING btree ("user_id",lower("name"));