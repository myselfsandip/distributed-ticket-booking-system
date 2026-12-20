CREATE TYPE "public"."scan_result" AS ENUM('ADMITTED', 'ALREADY_USED', 'INVALID_SIGNATURE', 'VERSION_MISMATCH', 'QUEUED_OFFLINE', 'DUPLICATE_ADMISSION');--> statement-breakpoint
CREATE TYPE "public"."ticket_status" AS ENUM('VALID', 'ADMITTED', 'TRANSFERRED', 'REFUNDED');--> statement-breakpoint
CREATE TABLE "admissions" (
	"ticket_id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"gate_id" varchar(100) NOT NULL,
	"device_id" text NOT NULL,
	"admitted_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"id" text PRIMARY KEY NOT NULL,
	"gate_id" varchar(100) NOT NULL,
	"name" varchar(120) NOT NULL,
	"public_key" text,
	"clock_offset_ms" integer DEFAULT 0 NOT NULL,
	"registered_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inbox" (
	"message_id" text PRIMARY KEY NOT NULL,
	"event_type" varchar(80) NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" text PRIMARY KEY NOT NULL,
	"aggregate_id" text NOT NULL,
	"topic" varchar(80) NOT NULL,
	"event_type" varchar(80) NOT NULL,
	"correlation_id" varchar(64),
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "scan_events" (
	"id" text PRIMARY KEY NOT NULL,
	"ticket_id" text NOT NULL,
	"event_id" text NOT NULL,
	"event_title" varchar(160) NOT NULL,
	"tier_name" varchar(120) NOT NULL,
	"gate_id" varchar(100) NOT NULL,
	"device_id" text NOT NULL,
	"scanned_at_device" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"result" "scan_result" NOT NULL,
	"note" text,
	"offline" text DEFAULT 'false' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tickets" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"event_id" text NOT NULL,
	"event_title" varchar(160) NOT NULL,
	"event_venue" varchar(200) NOT NULL,
	"event_city" varchar(100) NOT NULL,
	"event_starts_at" timestamp with time zone NOT NULL,
	"tier_id" text NOT NULL,
	"tier_name" varchar(120) NOT NULL,
	"owner_user_id" text NOT NULL,
	"owner_email" varchar(255) NOT NULL,
	"status" "ticket_status" DEFAULT 'VALID' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"signed_payload" text NOT NULL,
	"qr_signature" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "tickets_outbox_unsent_idx" ON "outbox" USING btree ("created_at") WHERE "outbox"."sent_at" IS NULL;--> statement-breakpoint
CREATE INDEX "scan_events_ticket_idx" ON "scan_events" USING btree ("ticket_id");--> statement-breakpoint
CREATE INDEX "scan_events_event_idx" ON "scan_events" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "scan_events_result_idx" ON "scan_events" USING btree ("result");--> statement-breakpoint
CREATE INDEX "tickets_owner_idx" ON "tickets" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "tickets_event_idx" ON "tickets" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "tickets_order_idx" ON "tickets" USING btree ("order_id");