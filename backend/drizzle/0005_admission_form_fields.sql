-- Fields captured on the paper admission form, and passport photos.
-- Religion/caste are still not stored (SRS 3.3). Aadhaar is kept only as its last 4 digits.
ALTER TABLE "students" ADD COLUMN "place_of_birth" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "previous_school" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "mother_name" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "aadhaar_last4" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "admitted_class" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "form_number" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "source_ref" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "remarks" text;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_aadhaar_last4" CHECK ("students"."aadhaar_last4" is null or "students"."aadhaar_last4" ~ '^[0-9]{4}$');--> statement-breakpoint
ALTER TABLE "guardians" ADD COLUMN "alt_phone" text;--> statement-breakpoint
ALTER TABLE "guardians" ADD COLUMN "qualification" text;--> statement-breakpoint
ALTER TABLE "guardians" ADD COLUMN "aadhaar_last4" text;--> statement-breakpoint
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_aadhaar_last4" CHECK ("guardians"."aadhaar_last4" is null or "guardians"."aadhaar_last4" ~ '^[0-9]{4}$');--> statement-breakpoint
CREATE TYPE "public"."photo_owner" AS ENUM('STUDENT', 'GUARDIAN');--> statement-breakpoint
CREATE TABLE "photos" (
	"id" text PRIMARY KEY NOT NULL,
	"school_id" text NOT NULL,
	"owner_type" "photo_owner" NOT NULL,
	"owner_id" text NOT NULL,
	"mime_type" text NOT NULL,
	"size" integer NOT NULL,
	"data" bytea NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "photos_size" CHECK ("photos"."size" between 1 and 2000000)
);
--> statement-breakpoint
ALTER TABLE "photos" ADD CONSTRAINT "photos_school_id_schools_id_fk" FOREIGN KEY ("school_id") REFERENCES "public"."schools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "photos_owner_uq" ON "photos" USING btree ("owner_type","owner_id");
