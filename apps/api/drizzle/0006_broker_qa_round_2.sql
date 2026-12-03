ALTER TYPE "public"."customer_status" ADD VALUE 'needs_changes';--> statement-breakpoint
ALTER TYPE "public"."request_type" ADD VALUE 'claim';--> statement-breakpoint
CREATE TABLE "call_outcomes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"outcome" text NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "credit_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"cartons" integer NOT NULL,
	"amount_cents" integer NOT NULL,
	"settled_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"month" text,
	"filename" text NOT NULL,
	"content_type" text NOT NULL,
	"data_b64" text NOT NULL,
	"uploaded_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "event_invites" (
	"event_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"answer" text,
	"answered_at" timestamp with time zone,
	"cartons_sold" integer,
	"commission_cents" integer,
	"commission_paid_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "event_invites_event_id_agent_id_pk" PRIMARY KEY("event_id","agent_id")
);
--> statement-breakpoint
CREATE TABLE "event_stock" (
	"event_id" uuid NOT NULL,
	"flavour" "flavour" NOT NULL,
	"cartons" integer NOT NULL,
	CONSTRAINT "event_stock_event_id_flavour_pk" PRIMARY KEY("event_id","flavour")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"place" text NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"invited_by" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "last_paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "hold_extended_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "hold_ending_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "hold_ended_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "paid_cents" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "commission_paid_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "lines" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pending_holder" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pending_iban_enc" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pending_iban_last4" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pending_bank" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pending_bic" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "pending_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "call_outcomes" ADD CONSTRAINT "call_outcomes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_outcomes" ADD CONSTRAINT "call_outcomes_agent_id_users_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_agent_id_users_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_invites" ADD CONSTRAINT "event_invites_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_invites" ADD CONSTRAINT "event_invites_agent_id_users_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_stock" ADD CONSTRAINT "event_stock_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "call_outcomes_order_idx" ON "call_outcomes" USING btree ("order_id","created_at");--> statement-breakpoint
CREATE INDEX "credit_notes_agent_idx" ON "credit_notes" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "documents_user_idx" ON "documents" USING btree ("user_id","kind");--> statement-breakpoint
CREATE INDEX "event_invites_agent_idx" ON "event_invites" USING btree ("agent_id");--> statement-breakpoint
-- Backfill for existing data. Orders already paid were paid in full.
UPDATE "orders" SET "paid_cents" = "total_cents" WHERE "paid_at" IS NOT NULL;--> statement-breakpoint
-- Until now a closed sale counted as commission paid; keep that for sales closed before this release.
UPDATE "orders" SET "commission_paid_at" = "invoiced_at" WHERE "status" = 'invoice_issued';--> statement-breakpoint
-- Ownership now runs from the last payment.
UPDATE "customers" c SET "last_paid_at" = sub.last FROM (SELECT "customer_id", max("paid_at") AS last FROM "orders" WHERE "paid_at" IS NOT NULL GROUP BY "customer_id") sub WHERE sub."customer_id" = c."id";--> statement-breakpoint
-- Holds that ended before this release don't raise a notification (or an e-mail to the customer) now.
UPDATE "orders" SET "hold_ended_notified_at" = now(), "hold_ending_notified_at" = now() WHERE "hold_until" < current_date;
