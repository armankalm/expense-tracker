CREATE TYPE "public"."expense_status" AS ENUM('confirmed', 'inbox');--> statement-breakpoint
CREATE TYPE "public"."guess_kind" AS ENUM('rule', 'keyword', 'none');--> statement-breakpoint
CREATE TABLE "merchant_rules" (
	"account_id" uuid NOT NULL,
	"merchant_key" text NOT NULL,
	"category_id" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "merchant_rules_account_id_merchant_key_pk" PRIMARY KEY("account_id","merchant_key")
);
--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "status" "expense_status" DEFAULT 'confirmed' NOT NULL;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "merchant" text;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "card" text;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "guess" "guess_kind";--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "duplicate_of" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "hook_token_hash" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "hook_last_used_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "merchant_rules" ADD CONSTRAINT "merchant_rules_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "merchant_rules" ADD CONSTRAINT "merchant_rules_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "expenses_inbox_idx" ON "expenses" USING btree ("created_by","status");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_hookTokenHash_unique" UNIQUE("hook_token_hash");