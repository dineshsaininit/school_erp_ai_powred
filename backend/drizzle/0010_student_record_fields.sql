-- The fields of the Leaving Certificate that had no place on the student record, so the office typed them for every print.
ALTER TABLE "students" ADD COLUMN "student_id_number" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "nationality" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "mother_tongue" text;
