/**
 * Database schema (Drizzle / PostgreSQL).
 *
 * - Every tenant table carries school_id; every query filters on it.
 * - Enum values match the frontend contract (frontend/src/lib/types.ts) and
 *   the verified backend enums listed in the SRS (Ch. 17.1).
 * - Primary keys are text so the synthetic seed can keep the identifiers the
 *   frontend already references (e.g. "ex-2", "sec-12-A"). New rows get a
 *   prefixed random id (see common/ids.ts).
 * - Caste and category are stored because the school prints them on statutory
 *   certificates (client guidelines, 18 Dec 2026). Religion is NOT stored.
 * - Full Aadhaar numbers are stored only encrypted (common/aadhaar.ts).
 */
import { sql } from "drizzle-orm";
import {
  boolean, check, date, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, uniqueIndex,
} from "drizzle-orm/pg-core";
import { bigint, customType } from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer | Uint8Array }>({
  dataType: () => "bytea",
  fromDriver: (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v)),
});

/* ---------- enums ---------- */
export const lifecycle = pgEnum("lifecycle", ["ACTIVE", "INACTIVE"]);
export const schoolRole = pgEnum("school_role", ["SCHOOL_ADMIN", "PRINCIPAL", "TEACHER", "ACCOUNTANT", "STAFF", "PARENT", "STUDENT"]);
export const guardianRelationship = pgEnum("guardian_relationship", ["MOTHER", "FATHER", "GUARDIAN", "OTHER"]);
export const enrollmentStatus = pgEnum("enrollment_status", ["ACTIVE", "COMPLETED", "WITHDRAWN"]);
export const teachingResponsibility = pgEnum("teaching_responsibility", ["CLASS_TEACHER", "SUBJECT_TEACHER"]);
export const gender = pgEnum("gender", ["M", "F"]);
export const subjectKind = pgEnum("subject_kind", ["CORE", "LANGUAGE", "ELECTIVE", "ACTIVITY"]);
export const attendanceMark = pgEnum("attendance_mark", ["P", "A", "L", "H"]);
export const invoiceStatus = pgEnum("invoice_status", ["PAID", "PARTIAL", "PENDING", "OVERDUE"]);
export const paymentMode = pgEnum("payment_mode", ["CASH", "UPI", "CARD", "CHEQUE", "NET_BANKING"]);
export const feeFrequency = pgEnum("fee_frequency", ["ANNUAL", "TERM", "ONE_TIME"]);
export const examStatus = pgEnum("exam_status", ["SCHEDULED", "ONGOING", "MARKS_ENTRY", "PUBLISHED"]);
export const noticeCategory = pgEnum("notice_category", ["ACADEMIC", "EVENT", "HOLIDAY", "FEES", "GENERAL", "URGENT"]);
export const approvalType = pgEnum("approval_type", ["LEAVE", "CONCESSION", "TEACHER_MOVEMENT", "CERTIFICATE", "RESULT_PUBLISH", "USER_ACCESS"]);
export const decisionStatus = pgEnum("decision_status", ["PENDING", "APPROVED", "REJECTED"]);
export const priority = pgEnum("priority", ["LOW", "NORMAL", "HIGH"]);
export const admissionStage = pgEnum("admission_stage", ["INQUIRY", "APPLICATION", "VERIFICATION", "DECISION", "ENROLLED", "CORRECTION_REQUESTED", "OFFERED", "WAITLISTED", "DECLINED", "WITHDRAWN"]);
export const admissionSource = pgEnum("admission_source", ["WALK_IN", "WEBSITE", "REFERRAL", "SOCIAL"]);
export const calendarKind = pgEnum("calendar_kind", ["HOLIDAY", "EXAM", "EVENT", "MEETING", "DEADLINE"]);
export const leaveKind = pgEnum("leave_kind", ["CASUAL", "SICK", "EARNED", "DUTY"]);
export const routeStatus = pgEnum("route_status", ["ON_ROUTE", "AT_SCHOOL", "IDLE"]);
export const auditAction = pgEnum("audit_action", ["CREATE", "UPDATE", "ARCHIVE", "LOGIN", "LOGOUT", "APPROVE", "REJECT", "PRINT", "PAYMENT"]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();
const schoolId = () => text("school_id").notNull().references(() => schools.id, { onDelete: "restrict" });

/* ---------- platform ---------- */
export const schools = pgTable("schools", {
  id: text("id").primaryKey(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  timezone: text("timezone").notNull().default("Asia/Kolkata"),
  status: lifecycle("status").notNull().default("ACTIVE"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("schools_code_uq").on(sql`lower(${t.code})`),
  check("schools_name_len", sql`char_length(${t.name}) between 1 and 150`),
]);

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  /** Either an email or a mobile number identifies the account (parents often have only a mobile). */
  email: text("email"),
  /** Indian mobile number, 10 digits without +91. */
  phone: text("phone"),
  fullName: text("full_name").notNull(),
  /** scrypt hash (see modules/auth/password.ts); null = cannot sign in with a password */
  passwordHash: text("password_hash"),
  /** Set for accounts the office created with a temporary password: nothing else works until it is changed. */
  mustChangePassword: boolean("must_change_password").notNull().default(false),
  /** Authenticator-app secret (base32). Only used once two-step sign-in is turned on. */
  totpSecret: text("totp_secret"),
  totpEnabledAt: timestamp("totp_enabled_at", { withTimezone: true }),
  /** Last 30-second step accepted, so one code cannot be used twice. */
  totpLastStep: bigint("totp_last_step", { mode: "number" }),
  status: lifecycle("status").notNull().default("ACTIVE"),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("users_email_uq").on(sql`lower(${t.email})`),
  uniqueIndex("users_phone_uq").on(t.phone).where(sql`${t.phone} is not null`),
  check("users_phone_format", sql`${t.phone} is null or ${t.phone} ~ '^[6-9][0-9]{9}$'`),
  check("users_email_or_phone", sql`${t.email} is not null or ${t.phone} is not null`),
]);

/** One-time codes for signing in when the authenticator phone is lost (stored hashed). */
export const userRecoveryCodes = pgTable("user_recovery_codes", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  codeHash: text("code_hash").notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
}, (t) => [index("user_recovery_codes_user_idx").on(t.userId)]);

/** Recent wrong passwords, kept in the database so limits survive a restart. */
export const loginFailures = pgTable("login_failures", {
  bucket: text("bucket").notNull(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("login_failures_bucket_at_idx").on(t.bucket, t.at)]);

export const schoolMemberships = pgTable("school_memberships", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  role: schoolRole("role").notNull(),
  title: text("title").notNull().default(""),
  /** TEACHER / STAFF / PRINCIPAL / ACCOUNTANT: the linked staff record */
  staffId: text("staff_id").references(() => staff.id, { onDelete: "restrict" }),
  status: lifecycle("status").notNull().default("ACTIVE"),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("memberships_school_user_uq").on(t.schoolId, t.userId)]);

/** PARENT: linked children. STUDENT: own record. */
export const userStudentLinks = pgTable("user_student_links", {
  schoolId: schoolId(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
}, (t) => [primaryKey({ columns: [t.userId, t.studentId] })]);

export const sessions = pgTable("sessions", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  /** SHA-256 of the bearer token; the token itself is never stored */
  tokenHash: text("token_hash").notNull(),
  createdAt: createdAt(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  ip: text("ip"),
  userAgent: text("user_agent"),
}, (t) => [
  uniqueIndex("sessions_token_hash_uq").on(t.tokenHash),
  check("sessions_expiry_after_creation", sql`${t.expiresAt} > ${t.createdAt}`),
]);

/** Per-school monotonic counters (receipt numbers etc.); row lock serialises allocation. */
export const counters = pgTable("counters", {
  schoolId: schoolId(),
  key: text("key").notNull(),
  value: integer("value").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.schoolId, t.key] })]);

export const auditEvents = pgTable("audit_events", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  actorUserId: text("actor_user_id").references(() => users.id, { onDelete: "restrict" }),
  actor: text("actor").notNull(),
  action: auditAction("action").notNull(),
  entity: text("entity").notNull(),
  entityId: text("entity_id"),
  /** Identifiers only — no admission/enrollment numbers (SRS NEW-PRIV-02) */
  summary: text("summary").notNull(),
  ip: text("ip"),
}, (t) => [index("audit_school_at_idx").on(t.schoolId, t.at)]);

/* ---------- academics ---------- */
export const academicYears = pgTable("academic_years", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  label: text("label").notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(),
  status: lifecycle("status").notNull().default("ACTIVE"),
  isCurrent: boolean("is_current").notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("academic_years_label_uq").on(t.schoolId, t.label),
  uniqueIndex("academic_years_one_current_uq").on(t.schoolId).where(sql`${t.isCurrent}`),
  check("academic_years_dates", sql`${t.startDate} < ${t.endDate}`),
]);

export const grades = pgTable("grades", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  academicYearId: text("academic_year_id").notNull().references(() => academicYears.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  displayOrder: integer("display_order").notNull(),
  status: lifecycle("status").notNull().default("ACTIVE"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("grades_name_uq").on(t.academicYearId, sql`lower(${t.name})`),
  check("grades_order_nonneg", sql`${t.displayOrder} >= 0`),
]);

export const sections = pgTable("sections", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  academicYearId: text("academic_year_id").notNull().references(() => academicYears.id, { onDelete: "restrict" }),
  gradeId: text("grade_id").notNull().references(() => grades.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  room: text("room").notNull().default(""),
  capacity: integer("capacity").notNull().default(40),
  status: lifecycle("status").notNull().default("ACTIVE"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("sections_name_uq").on(t.gradeId, sql`lower(${t.name})`),
  check("sections_capacity_pos", sql`${t.capacity} > 0`),
]);

export const subjects = pgTable("subjects", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  academicYearId: text("academic_year_id").notNull().references(() => academicYears.id, { onDelete: "restrict" }),
  code: text("code").notNull(),
  name: text("name").notNull(),
  kind: subjectKind("kind").notNull().default("CORE"),
  status: lifecycle("status").notNull().default("ACTIVE"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("subjects_code_uq").on(t.academicYearId, sql`upper(${t.code})`)]);

/* ---------- students & guardians ---------- */
export const students = pgTable("students", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  fullName: text("full_name").notNull(),
  admissionNumber: text("admission_number").notNull(),
  dateOfBirth: date("date_of_birth", { mode: "string" }),
  gender: gender("gender").notNull(),
  bloodGroup: text("blood_group"),
  address: text("address"),
  city: text("city"),
  admissionDate: date("admission_date", { mode: "string" }).notNull(),
  /** From the paper admission form. aadhaarLast4 is what screens show; the full number is in aadhaarEnc, encrypted. */
  placeOfBirth: text("place_of_birth"),
  previousSchool: text("previous_school"),
  motherName: text("mother_name"),
  aadhaarLast4: text("aadhaar_last4"),
  aadhaarEnc: text("aadhaar_enc"),
  caste: text("caste"),
  casteCategory: text("caste_category"),
  /** General Register number, given by the school. */
  grNumber: text("gr_number"),
  /** Permanent Education Number, given by the government (UDISE+). */
  penNumber: text("pen_number"),
  /** "Student ID number" on the Leaving Certificate (Saral). */
  studentIdNumber: text("student_id_number"),
  nationality: text("nationality"),
  motherTongue: text("mother_tongue"),
  /** Child of a teacher / staff member: gets the school's staff concession when billed. */
  isStaffWard: boolean("is_staff_ward").notNull().default(false),
  admittedClass: text("admitted_class"),
  formNumber: text("form_number"),
  /** Where the record came from (e.g. "Class 3 forms, page 61"); office use only. */
  sourceRef: text("source_ref"),
  /** Office notes, e.g. fields to check against the paper form; not shown to parents. */
  remarks: text("remarks"),
  status: lifecycle("status").notNull().default("ACTIVE"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("students_admission_number_uq").on(t.schoolId, sql`lower(${t.admissionNumber})`),
  check("students_name_len", sql`char_length(${t.fullName}) between 1 and 150`),
  check("students_admission_number_pattern", sql`${t.admissionNumber} ~ '^[A-Za-z0-9/_-]{1,40}$'`),
  uniqueIndex("students_gr_uq").on(t.schoolId, sql`lower(${t.grNumber})`).where(sql`${t.grNumber} is not null`),
  uniqueIndex("students_pen_uq").on(t.schoolId, t.penNumber).where(sql`${t.penNumber} is not null`),
  check("students_aadhaar_last4", sql`${t.aadhaarLast4} is null or ${t.aadhaarLast4} ~ '^[0-9]{4}$'`),
]);

export const guardians = pgTable("guardians", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  fullName: text("full_name").notNull(),
  email: text("email"),
  phone: text("phone"),
  altPhone: text("alt_phone"),
  occupation: text("occupation"),
  qualification: text("qualification"),
  aadhaarLast4: text("aadhaar_last4"),
  aadhaarEnc: text("aadhaar_enc"),
  status: lifecycle("status").notNull().default("ACTIVE"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  check("guardians_name_len", sql`char_length(${t.fullName}) between 1 and 150`),
  check("guardians_aadhaar_last4", sql`${t.aadhaarLast4} is null or ${t.aadhaarLast4} ~ '^[0-9]{4}$'`),
]);

/** Passport photos of students and guardians (cropped from admission forms). Kept in the DB so they survive redeploys. */
export const photoOwner = pgEnum("photo_owner", ["STUDENT", "GUARDIAN"]);
export const photos = pgTable("photos", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  ownerType: photoOwner("owner_type").notNull(),
  ownerId: text("owner_id").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  data: bytea("data").notNull(),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("photos_owner_uq").on(t.ownerType, t.ownerId),
  check("photos_size", sql`${t.size} between 1 and 2000000`),
]);

export const studentGuardians = pgTable("student_guardians", {
  schoolId: schoolId(),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  guardianId: text("guardian_id").notNull().references(() => guardians.id, { onDelete: "restrict" }),
  relationship: guardianRelationship("relationship").notNull(),
  isPrimary: boolean("is_primary").notNull().default(false),
  status: lifecycle("status").notNull().default("ACTIVE"),
}, (t) => [
  primaryKey({ columns: [t.studentId, t.guardianId] }),
  uniqueIndex("student_guardians_one_primary_uq").on(t.studentId).where(sql`${t.isPrimary} and ${t.status} = 'ACTIVE'`),
]);

export const enrollments = pgTable("enrollments", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  academicYearId: text("academic_year_id").notNull().references(() => academicYears.id, { onDelete: "restrict" }),
  gradeId: text("grade_id").notNull().references(() => grades.id, { onDelete: "restrict" }),
  sectionId: text("section_id").notNull().references(() => sections.id, { onDelete: "restrict" }),
  enrollmentNumber: text("enrollment_number").notNull(),
  rollNumber: integer("roll_number").notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }),
  status: enrollmentStatus("status").notNull().default("ACTIVE"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("enrollments_number_uq").on(t.schoolId, t.enrollmentNumber),
  uniqueIndex("enrollments_one_active_uq").on(t.studentId).where(sql`${t.status} = 'ACTIVE'`),
  index("enrollments_section_idx").on(t.sectionId, t.status),
  check("enrollments_dates", sql`${t.endDate} is null or ${t.endDate} >= ${t.startDate}`),
  check("enrollments_closed_has_end", sql`${t.status} = 'ACTIVE' or ${t.endDate} is not null`),
]);

/* ---------- people ---------- */
export const departments = pgTable("departments", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  name: text("name").notNull(),
  status: lifecycle("status").notNull().default("ACTIVE"),
}, (t) => [uniqueIndex("departments_name_uq").on(t.schoolId, sql`lower(${t.name})`)]);

export const designations = pgTable("designations", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  name: text("name").notNull(),
  status: lifecycle("status").notNull().default("ACTIVE"),
}, (t) => [uniqueIndex("designations_name_uq").on(t.schoolId, sql`lower(${t.name})`)]);

export const staff = pgTable("staff", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  staffCode: text("staff_code").notNull(),
  fullName: text("full_name").notNull(),
  gender: gender("gender").notNull(),
  employmentType: text("employment_type").notNull().default("PERMANENT"),
  joiningDate: date("joining_date", { mode: "string" }).notNull(),
  canTeach: boolean("can_teach").notNull().default(false),
  departmentId: text("department_id").references(() => departments.id, { onDelete: "restrict" }),
  designationId: text("designation_id").references(() => designations.id, { onDelete: "restrict" }),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  qualification: text("qualification").notNull().default(""),
  experienceYears: integer("experience_years").notNull().default(0),
  monthlySalary: integer("monthly_salary").notNull().default(0),
  status: lifecycle("status").notNull().default("ACTIVE"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("staff_code_uq").on(t.schoolId, sql`upper(${t.staffCode})`),
  check("staff_salary_nonneg", sql`${t.monthlySalary} >= 0`),
]);

export const teachingAssignments = pgTable("teaching_assignments", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  staffId: text("staff_id").notNull().references(() => staff.id, { onDelete: "restrict" }),
  academicYearId: text("academic_year_id").notNull().references(() => academicYears.id, { onDelete: "restrict" }),
  sectionId: text("section_id").notNull().references(() => sections.id, { onDelete: "restrict" }),
  subjectId: text("subject_id").references(() => subjects.id, { onDelete: "restrict" }),
  responsibility: teachingResponsibility("responsibility").notNull(),
  status: lifecycle("status").notNull().default("ACTIVE"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  uniqueIndex("ta_one_active_combo_uq").on(t.staffId, t.sectionId, sql`coalesce(${t.subjectId}, '')`, t.responsibility).where(sql`${t.status} = 'ACTIVE'`),
  uniqueIndex("ta_one_class_teacher_uq").on(t.sectionId).where(sql`${t.responsibility} = 'CLASS_TEACHER' and ${t.status} = 'ACTIVE'`),
  check("ta_subject_teacher_has_subject", sql`${t.responsibility} = 'CLASS_TEACHER' or ${t.subjectId} is not null`),
  index("ta_staff_idx").on(t.staffId, t.status),
]);

export const leaveRequests = pgTable("leave_requests", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  staffId: text("staff_id").notNull().references(() => staff.id, { onDelete: "restrict" }),
  fromDate: date("from_date", { mode: "string" }).notNull(),
  toDate: date("to_date", { mode: "string" }).notNull(),
  kind: leaveKind("kind").notNull(),
  reason: text("reason").notNull(),
  status: decisionStatus("status").notNull().default("PENDING"),
  createdAt: createdAt(),
}, (t) => [check("leave_dates", sql`${t.fromDate} <= ${t.toDate}`)]);

/* ---------- timetable ---------- */
export const timetableSlots = pgTable("timetable_slots", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  sectionId: text("section_id").notNull().references(() => sections.id, { onDelete: "restrict" }),
  day: integer("day").notNull(),
  period: integer("period").notNull(),
  subjectId: text("subject_id").notNull().references(() => subjects.id, { onDelete: "restrict" }),
  staffId: text("staff_id").references(() => staff.id, { onDelete: "restrict" }),
}, (t) => [
  uniqueIndex("timetable_section_slot_uq").on(t.sectionId, t.day, t.period),
  index("timetable_staff_idx").on(t.staffId),
  check("timetable_day_range", sql`${t.day} between 0 and 6`),
  check("timetable_period_range", sql`${t.period} between 0 and 11`),
]);

/* ---------- attendance ---------- */
export const attendanceEntries = pgTable("attendance_entries", {
  schoolId: schoolId(),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  sectionId: text("section_id").notNull().references(() => sections.id, { onDelete: "restrict" }),
  date: date("date", { mode: "string" }).notNull(),
  mark: attendanceMark("mark").notNull(),
  recordedBy: text("recorded_by").references(() => users.id, { onDelete: "restrict" }),
  recordedAt: timestamp("recorded_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.studentId, t.date] }),
  index("attendance_section_date_idx").on(t.sectionId, t.date),
  index("attendance_school_date_idx").on(t.schoolId, t.date),
]);

export const staffAttendance = pgTable("staff_attendance", {
  schoolId: schoolId(),
  staffId: text("staff_id").notNull().references(() => staff.id, { onDelete: "restrict" }),
  date: date("date", { mode: "string" }).notNull(),
  mark: attendanceMark("mark").notNull(),
}, (t) => [primaryKey({ columns: [t.staffId, t.date] }), index("staff_attendance_date_idx").on(t.schoolId, t.date)]);

/* ---------- fees ---------- */
export const feeComponents = pgTable("fee_components", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  name: text("name").notNull(),
  amount: integer("amount").notNull(),
  frequency: feeFrequency("frequency").notNull(),
  optional: boolean("optional").notNull().default(false),
}, (t) => [check("fee_components_amount_nonneg", sql`${t.amount} >= 0`)]);

export const feeInvoices = pgTable("fee_invoices", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  installment: text("installment").notNull(),
  dueDate: date("due_date", { mode: "string" }).notNull(),
  amount: integer("amount").notNull(),
  concession: integer("concession").notNull().default(0),
  paid: integer("paid").notNull().default(0),
  status: invoiceStatus("status").notNull(),
  /** Academic year the fee is for (null on very old rows = the current year). */
  academicYearId: text("academic_year_id").references(() => academicYears.id, { onDelete: "restrict" }),
  /** Short office note, e.g. "From 2025-26 fee sheet; teacher's ward discount ₹9,100". */
  note: text("note"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [
  index("fee_invoices_student_idx").on(t.studentId),
  index("fee_invoices_year_idx").on(t.schoolId, t.academicYearId),
  check("fee_invoices_amounts", sql`${t.amount} >= 0 and ${t.concession} between 0 and ${t.amount} and ${t.paid} between 0 and ${t.amount} - ${t.concession}`),
]);

export const payments = pgTable("payments", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  receiptNo: text("receipt_no").notNull(),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  invoiceId: text("invoice_id").notNull().references(() => feeInvoices.id, { onDelete: "restrict" }),
  amount: integer("amount").notNull(),
  mode: paymentMode("mode").notNull(),
  date: date("date", { mode: "string" }).notNull(),
  collectedBy: text("collected_by").notNull(),
  collectedByUserId: text("collected_by_user_id").references(() => users.id, { onDelete: "restrict" }),
  /** UPI / bank transaction number or cheque number for non-cash payments. */
  reference: text("reference"),
  createdAt: createdAt(),
}, (t) => [
  uniqueIndex("payments_receipt_uq").on(t.schoolId, t.receiptNo),
  index("payments_school_date_idx").on(t.schoolId, t.date),
  check("payments_amount_pos", sql`${t.amount} > 0`),
]);

/* ---------- examinations ---------- */
export const exams = pgTable("exams", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  academicYearId: text("academic_year_id").notNull().references(() => academicYears.id, { onDelete: "restrict" }),
  name: text("name").notNull(),
  term: text("term").notNull(),
  startDate: date("start_date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }).notNull(),
  maxMarks: integer("max_marks").notNull(),
  status: examStatus("status").notNull().default("SCHEDULED"),
  createdAt: createdAt(),
}, (t) => [
  check("exams_dates", sql`${t.startDate} <= ${t.endDate}`),
  check("exams_max_pos", sql`${t.maxMarks} > 0`),
]);

export const examSubjects = pgTable("exam_subjects", {
  examId: text("exam_id").notNull().references(() => exams.id, { onDelete: "restrict" }),
  subjectId: text("subject_id").notNull().references(() => subjects.id, { onDelete: "restrict" }),
  position: integer("position").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.examId, t.subjectId] })]);

export const examGrades = pgTable("exam_grades", {
  examId: text("exam_id").notNull().references(() => exams.id, { onDelete: "restrict" }),
  gradeId: text("grade_id").notNull().references(() => grades.id, { onDelete: "restrict" }),
}, (t) => [primaryKey({ columns: [t.examId, t.gradeId] })]);

export const examMarks = pgTable("exam_marks", {
  schoolId: schoolId(),
  examId: text("exam_id").notNull().references(() => exams.id, { onDelete: "restrict" }),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  subjectId: text("subject_id").notNull().references(() => subjects.id, { onDelete: "restrict" }),
  obtained: integer("obtained"),
  max: integer("max").notNull(),
  updatedBy: text("updated_by").references(() => users.id, { onDelete: "restrict" }),
  updatedAt: updatedAt(),
}, (t) => [
  primaryKey({ columns: [t.examId, t.studentId, t.subjectId] }),
  check("exam_marks_range", sql`${t.obtained} is null or (${t.obtained} between 0 and ${t.max})`),
]);

/* ---------- homework ---------- */
export const homework = pgTable("homework", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  sectionId: text("section_id").notNull().references(() => sections.id, { onDelete: "restrict" }),
  subjectId: text("subject_id").notNull().references(() => subjects.id, { onDelete: "restrict" }),
  title: text("title").notNull(),
  description: text("description").notNull().default(""),
  assignedOn: date("assigned_on", { mode: "string" }).notNull(),
  dueDate: date("due_date", { mode: "string" }).notNull(),
  assignedBy: text("assigned_by").notNull().references(() => staff.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
}, (t) => [
  index("homework_section_idx").on(t.sectionId),
  check("homework_due_after_assigned", sql`${t.dueDate} >= ${t.assignedOn}`),
]);

export const homeworkSubmissions = pgTable("homework_submissions", {
  homeworkId: text("homework_id").notNull().references(() => homework.id, { onDelete: "restrict" }),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.homeworkId, t.studentId] })]);

/** Files on homework: teacher attachments (studentId null) and student submissions. Kept in the DB so they survive redeploys. */
export const homeworkFileKind = pgEnum("homework_file_kind", ["ATTACHMENT", "SUBMISSION"]);
export const homeworkFiles = pgTable("homework_files", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  homeworkId: text("homework_id").notNull().references(() => homework.id, { onDelete: "cascade" }),
  studentId: text("student_id").references(() => students.id, { onDelete: "restrict" }),
  kind: homeworkFileKind("kind").notNull(),
  fileName: text("file_name").notNull(),
  mimeType: text("mime_type").notNull(),
  size: integer("size").notNull(),
  data: bytea("data").notNull(),
  uploadedBy: text("uploaded_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
}, (t) => [index("homework_files_homework_idx").on(t.homeworkId)]);

/* ---------- communication & workflow ---------- */
export const notices = pgTable("notices", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  category: noticeCategory("category").notNull(),
  audience: jsonb("audience").$type<("ALL" | "PARENTS" | "STUDENTS" | "STAFF")[]>().notNull(),
  date: date("date", { mode: "string" }).notNull(),
  author: text("author").notNull(),
  pinned: boolean("pinned").notNull().default(false),
  createdBy: text("created_by").references(() => users.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
});

export const approvals = pgTable("approvals", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  type: approvalType("type").notNull(),
  title: text("title").notNull(),
  requestedBy: text("requested_by").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  details: text("details").notNull().default(""),
  amount: integer("amount"),
  status: decisionStatus("status").notNull().default("PENDING"),
  priority: priority("priority").notNull().default("NORMAL"),
  /** Optional link to the record the decision applies to (e.g. leave_request) */
  refType: text("ref_type"),
  refId: text("ref_id"),
  decidedBy: text("decided_by").references(() => users.id, { onDelete: "restrict" }),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  note: text("note"),
});

export const admissions = pgTable("admissions", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  applicantName: text("applicant_name").notNull(),
  gradeApplied: text("grade_applied").notNull(),
  guardianName: text("guardian_name").notNull(),
  phone: text("phone").notNull(),
  stage: admissionStage("stage").notNull().default("INQUIRY"),
  source: admissionSource("source").notNull(),
  createdAt: date("created_at", { mode: "string" }).notNull(),
  score: integer("score"),
  referenceNo: text("reference_no"),
  route: text("route").notNull().default("GENERAL"),
  ageProof: text("age_proof"),
  dateOfBirth: date("date_of_birth", { mode: "string" }),
  email: text("email"),
  /** Optional message from the public enquiry form. */
  note: text("note"),
}, (t) => [check("admissions_score_range", sql`${t.score} is null or ${t.score} between 0 and 100`)]);

export const calendarEvents = pgTable("calendar_events", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  title: text("title").notNull(),
  date: date("date", { mode: "string" }).notNull(),
  endDate: date("end_date", { mode: "string" }),
  kind: calendarKind("kind").notNull(),
}, (t) => [check("calendar_dates", sql`${t.endDate} is null or ${t.endDate} >= ${t.date}`)]);

/* ---------- library & transport ---------- */
export const books = pgTable("books", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  title: text("title").notNull(),
  author: text("author").notNull(),
  category: text("category").notNull(),
  copies: integer("copies").notNull(),
  available: integer("available").notNull(),
  isbn: text("isbn").notNull(),
}, (t) => [check("books_available_range", sql`${t.available} between 0 and ${t.copies}`)]);

export const bookIssues = pgTable("book_issues", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  bookId: text("book_id").notNull().references(() => books.id, { onDelete: "restrict" }),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  issuedOn: date("issued_on", { mode: "string" }).notNull(),
  dueOn: date("due_on", { mode: "string" }).notNull(),
  returnedOn: date("returned_on", { mode: "string" }),
});

export const transportRoutes = pgTable("transport_routes", {
  id: text("id").primaryKey(),
  schoolId: schoolId(),
  name: text("name").notNull(),
  vehicleNo: text("vehicle_no").notNull(),
  driver: text("driver").notNull(),
  driverPhone: text("driver_phone").notNull(),
  stops: jsonb("stops").$type<{ name: string; time: string }[]>().notNull(),
  capacity: integer("capacity").notNull(),
  students: integer("students").notNull().default(0),
  status: routeStatus("status").notNull().default("IDLE"),
});

/* ---------- SRS v2.1 additions ---------- */
const sid = () => text("school_id").notNull().references(() => schools.id, { onDelete: "restrict" });

export const schoolProfile = pgTable("school_profile", {
  schoolId: text("school_id").primaryKey().references(() => schools.id, { onDelete: "restrict" }),
  udiseCode: text("udise_code").notNull().default("XXXXXXXXXXX"),
  affiliationNo: text("affiliation_no").notNull().default("XXXXXXX"),
  address: text("address").notNull().default(""),
  dpoContact: text("dpo_contact").notNull().default(""),
  bankAccountName: text("bank_account_name").notNull().default(""),
  bankName: text("bank_name").notNull().default(""),
  bankBranch: text("bank_branch").notNull().default(""),
  bankAccountNo: text("bank_account_no").notNull().default(""),
  bankIfsc: text("bank_ifsc").notNull().default(""),
  upiId: text("upi_id").notNull().default(""),
  /** Concession for children of staff, % of the fee. */
  staffWardPercent: integer("staff_ward_percent").notNull().default(35),
  /** Message parents by themselves when fees are overdue, at most once every feeReminderDays days. */
  autoFeeReminders: boolean("auto_fee_reminders").notNull().default(false),
  feeReminderDays: integer("fee_reminder_days").notNull().default(7),
  updatedAt: updatedAt(),
});

export const masterDataValues = pgTable("master_data_values", {
  id: text("id").primaryKey(), schoolId: sid(), type: text("type").notNull(), value: text("value").notNull(),
});

export const hpcTemplates = pgTable("hpc_templates", {
  id: text("id").primaryKey(), schoolId: sid(), stage: text("stage").notNull(), version: integer("version").notNull(),
  periods: jsonb("periods").$type<string[]>().notNull(),
  levels: jsonb("levels").$type<Record<"BEGINNER" | "PROGRESSING" | "PROFICIENT", { en: string; mr: string }>>().notNull(),
  publicationEnabled: boolean("publication_enabled").notNull().default(false),
  createdAt: createdAt(),
});

export const hpcCompetencies = pgTable("hpc_competencies", {
  id: text("id").primaryKey(), schoolId: sid(), stage: text("stage").notNull(), domain: text("domain").notNull(),
  code: text("code").notNull(), text: text("text").notNull(), position: integer("position").notNull().default(0),
});

export const hpcObservations = pgTable("hpc_observations", {
  id: text("id").primaryKey(), schoolId: sid(),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  competencyId: text("competency_id").notNull().references(() => hpcCompetencies.id, { onDelete: "restrict" }),
  term: text("term").notNull(), mode: text("mode").$type<"LEVEL" | "ANECDOTAL" | "CHECKLIST" | "EVENT">().notNull(),
  level: text("level").$type<"BEGINNER" | "PROGRESSING" | "PROFICIENT">(), note: text("note"), context: text("context"),
  eventCount: integer("event_count"), observedOn: date("observed_on", { mode: "string" }).notNull(),
  evaluatorUserId: text("evaluator_user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  evaluatorRole: text("evaluator_role").notNull(), templateVersion: integer("template_version").notNull(), createdAt: createdAt(),
});

export const hpcParentFeedback = pgTable("hpc_parent_feedback", {
  id: text("id").primaryKey(), schoolId: sid(),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  term: text("term").notNull(), enjoys: text("enjoys").notNull().default(""), support: text("support").notNull().default(""),
  share: text("share").notNull().default(""), vaccinationComplete: boolean("vaccination_complete"),
  submittedBy: text("submitted_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  submittedOn: date("submitted_on", { mode: "string" }).notNull(),
});

export const hpcCards = pgTable("hpc_cards", {
  id: text("id").primaryKey(), schoolId: sid(),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  term: text("term").notNull(), stage: text("stage").notNull(), templateVersion: integer("template_version").notNull(),
  version: integer("version").notNull().default(1),
  state: text("state").$type<"DRAFT" | "SUBMITTED" | "MODERATED" | "PUBLISHED" | "CORRECTED">().notNull().default("DRAFT"),
  snapshot: jsonb("snapshot").$type<Record<string, unknown>>().notNull(),
  teacherSummary: text("teacher_summary").notNull().default(""),
  compiledBy: text("compiled_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  moderatedBy: text("moderated_by").references(() => users.id, { onDelete: "restrict" }),
  publishedBy: text("published_by").references(() => users.id, { onDelete: "restrict" }),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  correctionReason: text("correction_reason"), createdAt: createdAt(),
});

export const documentTypes = pgTable("document_types", {
  code: text("code").notNull(), schoolId: sid(), name: text("name").notNull(),
  protected: boolean("protected").notNull().default(false), feeHold: boolean("fee_hold").notNull().default(false),
  needsHead: boolean("needs_head").notNull().default(false),
}, (t) => [primaryKey({ columns: [t.schoolId, t.code] })]);

export const documentRequests = pgTable("document_requests", {
  id: text("id").primaryKey(), schoolId: sid(),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  typeCode: text("type_code").notNull(), purpose: text("purpose").notNull(), neededBy: date("needed_by", { mode: "string" }),
  status: text("status").$type<"SUBMITTED" | "VERIFICATION" | "NEEDS_INFO" | "APPROVED" | "AWAITING_CLEARANCE" | "ISSUED" | "REJECTED" | "CANCELLED" | "REVOKED">().notNull().default("SUBMITTED"),
  requestedBy: text("requested_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  history: jsonb("history").$type<{ at: string; by: string; action: string; note?: string }[]>().notNull().default([]),
  issueNumber: text("issue_number"), issuedAt: timestamp("issued_at", { withTimezone: true }), issuedBy: text("issued_by"),
  revokedReason: text("revoked_reason"), createdAt: createdAt(),
});

/** Papers the family gave at admission: a scanned file, or just "original seen". Kind OTHER = an extra document the office named. */
export const studentDocuments = pgTable("student_documents", {
  id: text("id").primaryKey(), schoolId: sid(),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  kind: text("kind").notNull(), label: text("label").notNull(), originalSeen: boolean("original_seen").notNull().default(false),
  fileName: text("file_name"), mimeType: text("mime_type"), size: integer("size"), data: bytea("data"),
  addedBy: text("added_by").notNull(), createdAt: createdAt(),
}, (t) => [index("student_documents_student_idx").on(t.studentId), uniqueIndex("student_documents_kind_uq").on(t.studentId, t.kind).where(sql`${t.kind} <> 'OTHER'`)]);

/** School expense register. An entry is never edited away: a mistake is cancelled with a reason. */
export const expenses = pgTable("expenses", {
  id: text("id").primaryKey(), schoolId: sid(), date: date("date", { mode: "string" }).notNull(),
  category: text("category").notNull(), description: text("description").notNull().default(""), quantity: integer("quantity"),
  amount: integer("amount").notNull(), mode: paymentMode("mode").notNull(), reference: text("reference"), paidTo: text("paid_to"),
  /** For books / notebooks given to one student. */
  studentId: text("student_id").references(() => students.id, { onDelete: "restrict" }),
  voidReason: text("void_reason"), addedBy: text("added_by").notNull(), createdAt: createdAt(),
}, (t) => [index("expenses_school_date_idx").on(t.schoolId, t.date)]);

/** One row per staff member per month; paidOn null = still to be paid. Records payments, does not move money. */
export const salaryPayments = pgTable("salary_payments", {
  id: text("id").primaryKey(), schoolId: sid(),
  staffId: text("staff_id").notNull().references(() => staff.id, { onDelete: "restrict" }),
  month: text("month").notNull(), gross: integer("gross").notNull(), allowances: integer("allowances").notNull().default(0), deductions: integer("deductions").notNull().default(0),
  note: text("note"), paidOn: date("paid_on", { mode: "string" }), mode: paymentMode("mode"), reference: text("reference"), paidBy: text("paid_by"), createdAt: createdAt(),
}, (t) => [uniqueIndex("salary_staff_month_uq").on(t.staffId, t.month), index("salary_school_month_idx").on(t.schoolId, t.month)]);

export const bookCopies = pgTable("book_copies", {
  id: text("id").primaryKey(), schoolId: sid(),
  bookId: text("book_id").notNull().references(() => books.id, { onDelete: "restrict" }),
  accessionNo: text("accession_no").notNull(), qrCode: text("qr_code").notNull(),
  condition: text("condition").$type<"GOOD" | "DAMAGED" | "LOST" | "WITHDRAWN">().notNull().default("GOOD"), shelf: text("shelf"),
});

export const loans = pgTable("loans", {
  id: text("id").primaryKey(), schoolId: sid(),
  copyId: text("copy_id").notNull().references(() => bookCopies.id, { onDelete: "restrict" }),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  issuedOn: date("issued_on", { mode: "string" }).notNull(), dueOn: date("due_on", { mode: "string" }).notNull(),
  returnedOn: date("returned_on", { mode: "string" }),
  issuedBy: text("issued_by").notNull().references(() => users.id, { onDelete: "restrict" }),
});

/* ---------- AI assistant (Aasiom_School_OS_AI_Opportunities.pdf) ----------
 * AI only ever drafts. Every draft is stored with who asked, which data categories were used,
 * and who approved it; nothing reaches a family until a person approves (ai_drafts.status = APPROVED). */
export const aiDrafts = pgTable("ai_drafts", {
  id: text("id").primaryKey(), schoolId: sid(),
  feature: text("feature").$type<"NARRATIVE" | "NOTICE" | "FEE_REMINDER" | "LESSON" | "TIMETABLE" | "ADMISSION_DOC">().notNull(),
  title: text("title").notNull().default(""),
  language: text("language").notNull().default("en"),
  /** AI = written by the model; TEMPLATE = AI unavailable, deterministic starting text for the person to edit */
  source: text("source").$type<"AI" | "TEMPLATE">().notNull(),
  originalText: text("original_text").notNull(),
  finalText: text("final_text"),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
  /** Categories of data that went into the prompt (never values), e.g. "observations (7)" */
  dataUsed: jsonb("data_used").$type<string[]>().notNull().default([]),
  /** Guardrail findings the approver must acknowledge */
  flags: jsonb("flags").$type<string[]>().notNull().default([]),
  status: text("status").$type<"DRAFT" | "APPROVED" | "REJECTED">().notNull().default("DRAFT"),
  model: text("model"),
  requestedBy: text("requested_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  requestedByName: text("requested_by_name").notNull(),
  decidedBy: text("decided_by").references(() => users.id, { onDelete: "restrict" }),
  decidedByName: text("decided_by_name"),
  decidedAt: timestamp("decided_at", { withTimezone: true }),
  createdAt: createdAt(),
}, (t) => [index("ai_drafts_school_status_idx").on(t.schoolId, t.status, t.feature)]);

/** Alerts for staff (coverage nudges, attendance alerts). Internal only; families never see these. */
export const aiInbox = pgTable("ai_inbox", {
  id: text("id").primaryKey(), schoolId: sid(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  kind: text("kind").$type<"COVERAGE_NUDGE" | "ATTENDANCE_ALERT">().notNull(),
  title: text("title").notNull(), body: text("body").notNull(), link: text("link"),
  day: date("day", { mode: "string" }).notNull(),
  readAt: timestamp("read_at", { withTimezone: true }), createdAt: createdAt(),
}, (t) => [index("ai_inbox_user_idx").on(t.userId, t.readAt)]);

/** Approved messages to a child's family (fee reminders). Parents read only their own children's rows. */
export const familyMessages = pgTable("family_messages", {
  id: text("id").primaryKey(), schoolId: sid(),
  studentId: text("student_id").notNull().references(() => students.id, { onDelete: "restrict" }),
  kind: text("kind").notNull(), title: text("title").notNull(), body: text("body").notNull(), language: text("language").notNull().default("en"),
  draftId: text("draft_id").references(() => aiDrafts.id, { onDelete: "restrict" }),
  approvedBy: text("approved_by").notNull().references(() => users.id, { onDelete: "restrict" }),
  createdAt: createdAt(),
}, (t) => [index("family_messages_student_idx").on(t.studentId)]);

/** One row per AI call (including the parent assistant): who, what categories of data, how many tokens. */
export const aiUsageLog = pgTable("ai_usage_log", {
  id: text("id").primaryKey(), schoolId: sid(),
  userId: text("user_id").references(() => users.id, { onDelete: "restrict" }),
  role: text("role"), feature: text("feature").notNull(),
  dataUsed: jsonb("data_used").$type<string[]>().notNull().default([]),
  provider: text("provider").notNull(), model: text("model"),
  inputTokens: integer("input_tokens").notNull().default(0), outputTokens: integer("output_tokens").notNull().default(0),
  ok: boolean("ok").notNull(), note: text("note"), createdAt: createdAt(),
}, (t) => [index("ai_usage_school_time_idx").on(t.schoolId, t.createdAt)]);
