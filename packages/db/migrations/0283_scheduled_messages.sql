CREATE TYPE "public"."scheduled_message_status" AS ENUM('scheduled', 'sent', 'failed', 'canceled');--> statement-breakpoint
CREATE TABLE "scheduled_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" uuid NOT NULL,
	"channel_id" uuid NOT NULL,
	"thread_id" uuid,
	"author_user_id" text NOT NULL,
	"body" text NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"timezone" text NOT NULL,
	"status" "scheduled_message_status" DEFAULT 'scheduled' NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"delivery_token" uuid DEFAULT gen_random_uuid() NOT NULL,
	"sending_at" timestamp with time zone,
	"sent_message_id" uuid,
	"sent_at" timestamp with time zone,
	"failure_code" text,
	"failure_message" text,
	"canceled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "scheduled_messages" ADD CONSTRAINT "scheduled_messages_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_messages" ADD CONSTRAINT "scheduled_messages_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_messages" ADD CONSTRAINT "scheduled_messages_org_id_channel_id_channels_org_id_id_fk" FOREIGN KEY ("org_id","channel_id") REFERENCES "public"."channels"("org_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "scheduled_messages_org_id_author_user_id_status_scheduled_at_index" ON "scheduled_messages" USING btree ("org_id","author_user_id","status","scheduled_at");--> statement-breakpoint
CREATE INDEX "scheduled_messages_org_id_channel_id_author_user_id_status_scheduled_at_index" ON "scheduled_messages" USING btree ("org_id","channel_id","author_user_id","status","scheduled_at");--> statement-breakpoint
CREATE INDEX "scheduled_messages_org_id_scheduled_at_index" ON "scheduled_messages" USING btree ("org_id","scheduled_at") WHERE "scheduled_messages"."status" = 'scheduled';
