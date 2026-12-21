ALTER TYPE "public"."notification_type" ADD VALUE 'project_duplicated' BEFORE 'inventory_request_approved';--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "duplicated_from_id" uuid;--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_duplicated_from_id_projects_id_fk" FOREIGN KEY ("duplicated_from_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "projects_duplicated_from_id_idx" ON "projects" USING btree ("duplicated_from_id");