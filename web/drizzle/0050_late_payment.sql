ALTER TYPE "public"."message_kind" ADD VALUE IF NOT EXISTS 'booking-late-payment';--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "late_payment_at" timestamp with time zone;