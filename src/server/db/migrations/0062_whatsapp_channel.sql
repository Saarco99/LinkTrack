ALTER TYPE "public"."delivery_channel" ADD VALUE 'whatsapp';--> statement-breakpoint
ALTER TYPE "public"."suppression_channel" ADD VALUE 'whatsapp';--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "whatsapp_number" text;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_whatsapp_number_check" CHECK ("contact"."whatsapp_number" ~ '^[+][1-9][0-9]{6,14}$');