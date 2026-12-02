CREATE TABLE "nodes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"hostname" text NOT NULL,
	"zone" text NOT NULL,
	"tenant_account_id" text NOT NULL,
	"gateway" text NOT NULL,
	"parent_id" uuid,
	"tenancy" text DEFAULT 'shared' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"hosting_app" text,
	"hosting_url" text,
	"allow_ui_overrides" boolean DEFAULT true NOT NULL,
	"allow_backend_overrides" boolean DEFAULT false NOT NULL,
	"allow_ssr" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "nodes_hostname_key" UNIQUE("hostname")
);
--> statement-breakpoint
CREATE TABLE "stage_deployments" (
	"stage" text PRIMARY KEY NOT NULL,
	"account" text NOT NULL,
	"gateway" text NOT NULL,
	"url" text,
	"image" text,
	"data" text DEFAULT 'pglite' NOT NULL,
	"last_status" text DEFAULT 'deployed' NOT NULL,
	"last_deployed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nodes" ADD CONSTRAINT "nodes_parent_id_nodes_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."nodes"("id") ON DELETE no action ON UPDATE no action;