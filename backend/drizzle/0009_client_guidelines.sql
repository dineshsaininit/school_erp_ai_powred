-- Client guidelines of 18 Dec 2026: caste, GR and PEN numbers, full Aadhaar (encrypted by the app, never plain text),
-- staff-ward concession, school bank account, student document checklist, expenses, salaries, overdue messages,
-- and the school's decision that a leaving certificate needs all fees paid.
ALTER TABLE "students" ADD COLUMN "caste" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "caste_category" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "gr_number" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "pen_number" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "aadhaar_enc" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "is_staff_ward" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_aadhaar_enc" CHECK ("aadhaar_enc" is null or "aadhaar_enc" like 'v1.%');--> statement-breakpoint
CREATE UNIQUE INDEX "students_gr_uq" ON "students" ("school_id", lower("gr_number")) WHERE "gr_number" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "students_pen_uq" ON "students" ("school_id", "pen_number") WHERE "pen_number" is not null;--> statement-breakpoint
ALTER TABLE "guardians" ADD COLUMN "aadhaar_enc" text;--> statement-breakpoint
ALTER TABLE "guardians" ADD CONSTRAINT "guardians_aadhaar_enc" CHECK ("aadhaar_enc" is null or "aadhaar_enc" like 'v1.%');--> statement-breakpoint
ALTER TABLE "school_profile" ADD COLUMN "bank_account_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "school_profile" ADD COLUMN "bank_name" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "school_profile" ADD COLUMN "bank_branch" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "school_profile" ADD COLUMN "bank_account_no" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "school_profile" ADD COLUMN "bank_ifsc" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "school_profile" ADD COLUMN "upi_id" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "school_profile" ADD COLUMN "staff_ward_percent" integer DEFAULT 35 NOT NULL CHECK ("staff_ward_percent" between 0 and 100);--> statement-breakpoint
ALTER TABLE "school_profile" ADD COLUMN "auto_fee_reminders" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "school_profile" ADD COLUMN "fee_reminder_days" integer DEFAULT 7 NOT NULL CHECK ("fee_reminder_days" between 1 and 60);--> statement-breakpoint
UPDATE "document_types" SET "protected" = false, "fee_hold" = true WHERE "code" = 'TC';--> statement-breakpoint
CREATE TABLE "student_documents" (
	"id" text PRIMARY KEY NOT NULL,
	"school_id" text NOT NULL REFERENCES "schools"("id") ON DELETE restrict,
	"student_id" text NOT NULL REFERENCES "students"("id") ON DELETE restrict,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"original_seen" boolean DEFAULT false NOT NULL,
	"file_name" text,
	"mime_type" text,
	"size" integer,
	"data" bytea,
	"added_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_documents_size" CHECK ("size" is null or "size" between 1 and 5000000)
);--> statement-breakpoint
CREATE INDEX "student_documents_student_idx" ON "student_documents" ("student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "student_documents_kind_uq" ON "student_documents" ("student_id", "kind") WHERE "kind" <> 'OTHER';--> statement-breakpoint
CREATE TABLE "expenses" (
	"id" text PRIMARY KEY NOT NULL,
	"school_id" text NOT NULL REFERENCES "schools"("id") ON DELETE restrict,
	"date" date NOT NULL,
	"category" text NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"quantity" integer,
	"amount" integer NOT NULL CHECK ("amount" > 0),
	"mode" "payment_mode" NOT NULL,
	"reference" text,
	"paid_to" text,
	"student_id" text REFERENCES "students"("id") ON DELETE restrict,
	"void_reason" text,
	"added_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX "expenses_school_date_idx" ON "expenses" ("school_id", "date");--> statement-breakpoint
CREATE TABLE "salary_payments" (
	"id" text PRIMARY KEY NOT NULL,
	"school_id" text NOT NULL REFERENCES "schools"("id") ON DELETE restrict,
	"staff_id" text NOT NULL REFERENCES "staff"("id") ON DELETE restrict,
	"month" text NOT NULL CHECK ("month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	"gross" integer NOT NULL,
	"allowances" integer DEFAULT 0 NOT NULL,
	"deductions" integer DEFAULT 0 NOT NULL,
	"note" text,
	"paid_on" date,
	"mode" "payment_mode",
	"reference" text,
	"paid_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "salary_amounts" CHECK ("gross" >= 0 and "allowances" >= 0 and "deductions" between 0 and "gross" + "allowances")
);--> statement-breakpoint
CREATE UNIQUE INDEX "salary_staff_month_uq" ON "salary_payments" ("staff_id", "month");--> statement-breakpoint
CREATE INDEX "salary_school_month_idx" ON "salary_payments" ("school_id", "month");
