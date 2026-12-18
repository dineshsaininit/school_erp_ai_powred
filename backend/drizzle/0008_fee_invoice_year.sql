-- Which academic year a fee invoice belongs to (so past years' fees can be kept as history without
-- being counted in this year's totals), plus a short note (e.g. where an imported figure came from, discounts).
-- Existing invoices are assigned to the current academic year.
ALTER TABLE "fee_invoices" ADD COLUMN "academic_year_id" text REFERENCES "academic_years"("id") ON DELETE restrict;--> statement-breakpoint
ALTER TABLE "fee_invoices" ADD COLUMN "note" text;--> statement-breakpoint
UPDATE "fee_invoices" fi SET "academic_year_id" = ay."id" FROM "academic_years" ay WHERE ay."school_id" = fi."school_id" AND ay."is_current" AND fi."academic_year_id" IS NULL;--> statement-breakpoint
CREATE INDEX "fee_invoices_year_idx" ON "fee_invoices" ("school_id", "academic_year_id");
