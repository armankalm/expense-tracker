ALTER TYPE "public"."goal_entry_kind" ADD VALUE 'interest';--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "rate" double precision;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "capitalization" text DEFAULT 'monthly' NOT NULL;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "reinvest" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "goals" ADD COLUMN "tax_pct" double precision DEFAULT 0 NOT NULL;