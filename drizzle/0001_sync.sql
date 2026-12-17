CREATE TABLE "cards" (
	"account_id" uuid NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"barcode" text NOT NULL,
	"barcode_format" integer NOT NULL,
	"color" bigint NOT NULL,
	CONSTRAINT "cards_account_id_id_pk" PRIMARY KEY("account_id","id")
);
--> statement-breakpoint
CREATE TABLE "deleted_entities" (
	"account_id" uuid NOT NULL,
	"entity" text NOT NULL,
	"id" text NOT NULL,
	CONSTRAINT "deleted_entities_account_id_entity_id_pk" PRIMARY KEY("account_id","entity","id")
);
--> statement-breakpoint
CREATE TABLE "items" (
	"account_id" uuid NOT NULL,
	"id" text NOT NULL,
	"name" text NOT NULL,
	"completed_at" bigint,
	CONSTRAINT "items_account_id_id_pk" PRIMARY KEY("account_id","id")
);
--> statement-breakpoint
CREATE TABLE "processed_edits" (
	"account_id" uuid NOT NULL,
	"edit_id" uuid NOT NULL,
	"result" jsonb NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "processed_edits_account_id_edit_id_pk" PRIMARY KEY("account_id","edit_id")
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "revision" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "deleted_entities" ADD CONSTRAINT "deleted_entities_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "processed_edits" ADD CONSTRAINT "processed_edits_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "processed_edits_processed_at_idx" ON "processed_edits" USING btree ("processed_at");