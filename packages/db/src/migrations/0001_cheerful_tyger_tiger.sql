ALTER TYPE "public"."scan_status" ADD VALUE 'cancelled';--> statement-breakpoint
ALTER TABLE "scan" ADD COLUMN "progress" jsonb;--> statement-breakpoint
CREATE INDEX "finding_repoId_idx" ON "finding" USING btree ("repo_id");