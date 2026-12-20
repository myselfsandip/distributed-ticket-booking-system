CREATE TYPE "public"."order_status" AS ENUM('PENDING', 'CONFIRMED', 'EXPIRED', 'REFUNDED', 'FAILED');--> statement-breakpoint
CREATE TYPE "public"."saga_step" AS ENUM('CREATED', 'RESERVING', 'RESERVED', 'PAYMENT_PENDING', 'PAID', 'COMMITTING', 'ISSUING_TICKETS', 'CONFIRMED', 'FAILED', 'RELEASING', 'EXPIRED', 'REFUNDING', 'REFUNDED');--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"key" varchar(128) NOT NULL,
	"user_id" text NOT NULL,
	"request_hash" text NOT NULL,
	"response_body" jsonb NOT NULL,
	"status_code" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_keys_key_user_id_pk" PRIMARY KEY("key","user_id")
);
--> statement-breakpoint
CREATE TABLE "inbox" (
	"message_id" text PRIMARY KEY NOT NULL,
	"event_type" varchar(80) NOT NULL,
	"processed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" text PRIMARY KEY NOT NULL,
	"order_id" text NOT NULL,
	"tier_id" text NOT NULL,
	"tier_name" varchar(120) NOT NULL,
	"qty" integer NOT NULL,
	"unit_price_paise" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "orders" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"user_email" varchar(255) DEFAULT 'customer@passflow.dev' NOT NULL,
	"event_id" text NOT NULL,
	"event_title" varchar(160) NOT NULL,
	"event_venue" varchar(240) NOT NULL,
	"event_starts_at" timestamp with time zone NOT NULL,
	"status" "order_status" DEFAULT 'PENDING' NOT NULL,
	"saga_step" "saga_step" DEFAULT 'CREATED' NOT NULL,
	"total_paise" integer DEFAULT 0 NOT NULL,
	"idempotency_key" varchar(128) NOT NULL,
	"queue_token" text,
	"reservation_expires_at" timestamp with time zone NOT NULL,
	"razorpay_order_id" text,
	"razorpay_payment_id" text,
	"timeline" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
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
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_items_order_id_idx" ON "order_items" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "orders_user_id_idx" ON "orders" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "orders_event_id_idx" ON "orders" USING btree ("event_id");--> statement-breakpoint
CREATE INDEX "orders_status_saga_idx" ON "orders" USING btree ("status","saga_step");--> statement-breakpoint
CREATE INDEX "orders_created_at_idx" ON "orders" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "orders_outbox_unsent_idx" ON "outbox" USING btree ("created_at") WHERE "outbox"."sent_at" IS NULL;