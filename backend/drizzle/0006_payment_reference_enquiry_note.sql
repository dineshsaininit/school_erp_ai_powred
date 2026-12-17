-- Office payments by UPI, card, bank or cheque keep the transaction/cheque reference (handoff A02).
ALTER TABLE "payments" ADD COLUMN "reference" text;--> statement-breakpoint
-- The optional message a parent types on the public admission enquiry form.
ALTER TABLE "admissions" ADD COLUMN "note" text;
