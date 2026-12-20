CREATE TYPE "public"."event_category" AS ENUM('Music', 'Tech', 'Comedy', 'Design', 'Sports');--> statement-breakpoint
CREATE TYPE "public"."event_status" AS ENUM('ON_SALE', 'QUEUE_LIVE', 'UPCOMING', 'SOLD_OUT');--> statement-breakpoint
CREATE TYPE "public"."reservation_status" AS ENUM('HELD', 'COMMITTED', 'RELEASED', 'EXPIRED');--> statement-breakpoint
CREATE TABLE "events" (
	"id" text PRIMARY KEY NOT NULL,
	"organizer_id" text NOT NULL,
	"organizer_name" varchar(120) NOT NULL,
	"title" varchar(160) NOT NULL,
	"subtitle" varchar(280) NOT NULL,
	"description" text NOT NULL,
	"category" "event_category" NOT NULL,
	"venue" varchar(200) NOT NULL,
	"city" varchar(100) NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"doors_open_at" timestamp with time zone NOT NULL,
	"on_sale_at" timestamp with time zone NOT NULL,
	"status" "event_status" DEFAULT 'ON_SALE' NOT NULL,
	"waiting_room_enabled" boolean DEFAULT false NOT NULL,
	"cover_image" text NOT NULL,
	"gates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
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
CREATE TABLE "reservations" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"tier_id" text NOT NULL,
	"qty" integer NOT NULL,
	"status" "reservation_status" DEFAULT 'HELD' NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservation_qty_positive" CHECK ("reservations"."qty" > 0)
);
--> statement-breakpoint
CREATE TABLE "ticket_tiers" (
	"id" text PRIMARY KEY NOT NULL,
	"event_id" text NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"price_paise" integer NOT NULL,
	"total" integer NOT NULL,
	"available" integer NOT NULL,
	"reserved" integer DEFAULT 0 NOT NULL,
	"sold" integer DEFAULT 0 NOT NULL,
	"perks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tier_price_non_negative" CHECK ("ticket_tiers"."price_paise" >= 0),
	CONSTRAINT "tier_total_positive" CHECK ("ticket_tiers"."total" > 0),
	CONSTRAINT "tier_available_non_negative" CHECK ("ticket_tiers"."available" >= 0),
	CONSTRAINT "tier_reserved_non_negative" CHECK ("ticket_tiers"."reserved" >= 0),
	CONSTRAINT "tier_sold_non_negative" CHECK ("ticket_tiers"."sold" >= 0),
	CONSTRAINT "tier_stock_invariant" CHECK ("ticket_tiers"."sold" + "ticket_tiers"."reserved" + "ticket_tiers"."available" = "ticket_tiers"."total")
);
--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_tier_id_ticket_tiers_id_fk" FOREIGN KEY ("tier_id") REFERENCES "public"."ticket_tiers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ticket_tiers" ADD CONSTRAINT "ticket_tiers_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_status_idx" ON "events" USING btree ("status");--> statement-breakpoint
CREATE INDEX "events_city_idx" ON "events" USING btree ("city");--> statement-breakpoint
CREATE INDEX "events_starts_at_idx" ON "events" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "inventory_outbox_unsent_idx" ON "outbox" USING btree ("created_at") WHERE "outbox"."sent_at" IS NULL;--> statement-breakpoint
CREATE INDEX "reservations_order_id_idx" ON "reservations" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "reservations_tier_id_idx" ON "reservations" USING btree ("tier_id");--> statement-breakpoint
CREATE INDEX "reservations_status_expires_idx" ON "reservations" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "ticket_tiers_event_id_idx" ON "ticket_tiers" USING btree ("event_id");