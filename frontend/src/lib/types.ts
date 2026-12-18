/**
 * Domain types. Field names follow the backend schema described in the SRS
 * (schema.ts at the school ERP schema). Types marked "proposed" are for
 * modules that do not exist in the backend yet — the backend team can rename
 * fields; only src/lib/api needs to change.
 */

export type LifecycleStatus = "ACTIVE" | "INACTIVE";

export type Role =
  | "SCHOOL_ADMIN"
  | "PRINCIPAL"
  | "TEACHER"
  | "ACCOUNTANT"
  | "STAFF"
  | "PARENT"
  | "STUDENT";

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  title: string;
  /** For PARENT: linked student ids. For STUDENT: own id. For TEACHER: staff id. */
  linkedIds?: string[];
  phone?: string;
  /** The office set a temporary password: only the change-password screen is shown until it is changed. */
  mustChangePassword?: boolean;
  /** Two-step sign-in (authenticator app) is on. */
  twoStep?: boolean;
}

/* ---------- Academics (verified in backend) ---------- */
export interface AcademicYear {
  id: string;
  label: string;
  startDate: string;
  endDate: string;
  status: LifecycleStatus;
  isCurrent?: boolean;
}
export interface Grade {
  id: string;
  academicYearId: string;
  name: string;
  displayOrder: number;
  status: LifecycleStatus;
}
export interface Section {
  id: string;
  academicYearId: string;
  gradeId: string;
  name: string;
  room: string;
  capacity: number;
  status: LifecycleStatus;
}
export interface Subject {
  id: string;
  academicYearId: string;
  code: string;
  name: string;
  kind: "CORE" | "LANGUAGE" | "ELECTIVE" | "ACTIVITY";
  status: LifecycleStatus;
}

/* ---------- Students (verified) ---------- */
export type GuardianRelationship = "MOTHER" | "FATHER" | "GUARDIAN" | "OTHER";
export type EnrollmentStatus = "ACTIVE" | "COMPLETED" | "WITHDRAWN";

export interface Student {
  id: string;
  fullName: string;
  admissionNumber: string;
  dateOfBirth: string;
  status: LifecycleStatus;
  gender: "M" | "F";
  bloodGroup: string;
  category: string;
  religion: string;
  address: string;
  city: string;
  admissionDate: string;
  /* From the paper admission form (backend only; absent in the demo dataset). The full Aadhaar is never in here, only its last 4 digits. */
  caste?: string;
  casteCategory?: string;
  grNumber?: string;
  penNumber?: string;
  /** Student ID number (Saral), nationality and mother tongue, as on the Leaving Certificate. */
  studentIdNumber?: string;
  nationality?: string;
  motherTongue?: string;
  isStaffWard?: boolean;
  hasFullAadhaar?: boolean;
  placeOfBirth?: string;
  previousSchool?: string;
  motherName?: string;
  aadhaarLast4?: string;
  admittedClass?: string;
  formNumber?: string;
  /** Office-only: where the record came from and what to check against the paper form. */
  sourceRef?: string;
  remarks?: string;
}
export interface Guardian {
  id: string;
  fullName: string;
  email?: string;
  phone?: string;
  altPhone?: string;
  occupation?: string;
  qualification?: string;
  aadhaarLast4?: string;
  hasFullAadhaar?: boolean;
  status: LifecycleStatus;
}
export interface StudentGuardianLink {
  studentId: string;
  guardianId: string;
  relationship: GuardianRelationship;
  isPrimary: boolean;
  status: LifecycleStatus;
  /** A photo is stored for this guardian (served by the backend). */
  hasPhoto?: boolean;
}
export interface Enrollment {
  id: string;
  studentId: string;
  academicYearId: string;
  gradeId: string;
  sectionId: string;
  enrollmentNumber: string;
  rollNumber: number;
  startDate: string;
  endDate?: string;
  status: EnrollmentStatus;
}

/* ---------- People (verified) ---------- */
export interface Department { id: string; name: string; status: LifecycleStatus }
export interface Designation { id: string; name: string; status: LifecycleStatus }
export interface Staff {
  id: string;
  staffCode: string;
  fullName: string;
  gender: "M" | "F";
  employmentType: string;
  joiningDate: string;
  canTeach: boolean;
  departmentId?: string;
  designationId?: string;
  email: string;
  phone: string;
  qualification: string;
  experienceYears: number;
  monthlySalary: number;
  status: LifecycleStatus;
}
export type Responsibility = "CLASS_TEACHER" | "SUBJECT_TEACHER";
export interface TeachingAssignment {
  id: string;
  staffId: string;
  academicYearId: string;
  sectionId: string;
  subjectId?: string;
  responsibility: Responsibility;
  status: LifecycleStatus;
}

export interface AuditEvent {
  id: string;
  at: string;
  actor: string;
  action: "CREATE" | "UPDATE" | "ARCHIVE" | "LOGIN" | "APPROVE" | "REJECT" | "PRINT" | "PAYMENT";
  entity: string;
  summary: string;
  ip: string;
}

/* ---------- Proposed modules ---------- */
export type AttendanceMark = "P" | "A" | "L" | "H"; // present, absent, late, half-day

export interface FeeInvoice {
  id: string;
  studentId: string;
  installment: string;
  dueDate: string;
  amount: number;
  concession: number;
  paid: number;
  status: "PAID" | "PARTIAL" | "PENDING" | "OVERDUE";
  /** Office note, e.g. where an imported figure came from and any discount. */
  note?: string;
}
export interface Payment {
  id: string;
  receiptNo: string;
  studentId: string;
  invoiceId: string;
  amount: number;
  mode: "CASH" | "UPI" | "CARD" | "CHEQUE" | "NET_BANKING";
  date: string;
  collectedBy: string;
  /** Transaction or cheque number for non-cash payments. */
  reference?: string;
}
export interface FeeComponent { id: string; name: string; amount: number; frequency: "ANNUAL" | "TERM" | "ONE_TIME"; optional: boolean }
/** Everything a printed fee receipt shows for one payment. */
export interface FeeReceipt extends Payment {
  /** When the payment was recorded (ISO timestamp). */
  time: string;
  studentName: string;
  admissionNumber: string;
  className: string;
  rollNumber: number | null;
  academicYear: string;
  guardian: { name: string; relationship: "MOTHER" | "FATHER" | "GUARDIAN" | "OTHER"; phone: string } | null;
  invoice: { installment: string; dueDate: string; amount: number; concession: number; net: number; note: string };
  /** Paid on this fee before this receipt (includes amounts received before the school used this system). */
  paidBefore: number;
  /** Of paidBefore: received before this system was used, so it has no receipt here. */
  paidOutside: number;
  balanceAfter: number;
  earlier: { receiptNo: string; date: string; amount: number }[];
}

export interface Exam {
  id: string;
  name: string;
  term: "Term 1" | "Term 2";
  startDate: string;
  endDate: string;
  maxMarks: number;
  status: "SCHEDULED" | "ONGOING" | "MARKS_ENTRY" | "PUBLISHED";
}
export interface MarkEntry { examId: string; studentId: string; subjectId: string; obtained: number | null; max: number }

export interface Notice {
  id: string;
  title: string;
  body: string;
  category: "ACADEMIC" | "EVENT" | "HOLIDAY" | "FEES" | "GENERAL" | "URGENT";
  audience: ("ALL" | "PARENTS" | "STUDENTS" | "STAFF")[];
  date: string;
  author: string;
  pinned?: boolean;
}

export interface Homework {
  id: string;
  sectionId: string;
  subjectId: string;
  title: string;
  description: string;
  assignedOn: string;
  dueDate: string;
  assignedBy: string;
  submitted: number;
  total: number;
}

/** A file on homework: teacher attachment (studentId null) or a student's submission. */
export interface HomeworkFile {
  id: string;
  homeworkId: string;
  studentId: string | null;
  studentName: string | null;
  kind: "ATTACHMENT" | "SUBMISSION";
  fileName: string;
  mimeType: string;
  size: number;
  uploadedBy: string;
  uploaderName: string | null;
  uploadedAt: string;
  canDelete: boolean;
}
export interface HomeworkUpload { fileName: string; mimeType: string; dataBase64: string; studentId?: string }

export type ApprovalType = "LEAVE" | "CONCESSION" | "TEACHER_MOVEMENT" | "CERTIFICATE" | "RESULT_PUBLISH" | "USER_ACCESS";
export interface ApprovalRequest {
  id: string;
  type: ApprovalType;
  title: string;
  requestedBy: string;
  requestedAt: string;
  details: string;
  amount?: number;
  status: "PENDING" | "APPROVED" | "REJECTED";
  priority: "LOW" | "NORMAL" | "HIGH";
}

export type AdmissionStage = "INQUIRY" | "APPLICATION" | "VERIFICATION" | "DECISION" | "ENROLLED";
export interface AdmissionApplication {
  id: string;
  applicantName: string;
  gradeApplied: string;
  guardianName: string;
  phone: string;
  stage: AdmissionStage;
  source: "WALK_IN" | "WEBSITE" | "REFERRAL" | "SOCIAL";
  createdAt: string;
  score?: number;
  /** Website applications: the reference the parent was given, and their optional message. */
  referenceNo?: string;
  note?: string;
}

export interface TimetableSlot {
  sectionId: string;
  day: number; // 0 = Mon
  period: number;
  subjectId: string;
  staffId: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  date: string;
  endDate?: string;
  kind: "HOLIDAY" | "EXAM" | "EVENT" | "MEETING" | "DEADLINE";
}

export interface LeaveRequest {
  id: string;
  staffId: string;
  from: string;
  to: string;
  kind: "CASUAL" | "SICK" | "EARNED" | "DUTY";
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
}

export interface Book { id: string; title: string; author: string; category: string; copies: number; available: number; isbn: string }
export interface BookIssue { id: string; bookId: string; studentId: string; issuedOn: string; dueOn: string; returnedOn?: string; accessionNo?: string }

export interface TransportRoute {
  id: string;
  name: string;
  vehicleNo: string;
  driver: string;
  driverPhone: string;
  stops: { name: string; time: string }[];
  capacity: number;
  students: number;
  status: "ON_ROUTE" | "AT_SCHOOL" | "IDLE";
}

export interface Paged<T> { items: T[]; total: number; page: number; pageSize: number }

/* ---------- admin writes ---------- */
export interface StaffCreateInput {
  staffCode: string; fullName: string; gender: "M" | "F"; joiningDate: string; canTeach?: boolean;
  employmentType?: "PERMANENT" | "CONTRACT" | "PART_TIME" | "VISITING";
  departmentId?: string; designationId?: string; email?: string; phone?: string; qualification?: string; experienceYears?: number;
}
export interface SchoolProfile { name: string; code: string; udiseCode: string; affiliationNo: string; address: string; dpoContact: string; identityComplete: boolean;
  bankAccountName?: string; bankName?: string; bankBranch?: string; bankAccountNo?: string; bankIfsc?: string; upiId?: string;
  staffWardPercent?: number; autoFeeReminders?: boolean; feeReminderDays?: number }
export interface UserAccount {
  id: string; email: string; phone?: string; fullName: string; role: Role; title: string; staffId?: string; studentIds: string[];
  status: "ACTIVE" | "INACTIVE"; lastLoginAt?: string; twoStep?: boolean; mustChangePassword?: boolean;
}
export interface UserCreateInput { email?: string; phone?: string; fullName: string; password: string; role: Role; title?: string; staffId?: string; studentIds?: string[] }
export interface UserPatch extends Partial<Omit<UserCreateInput, "email" | "phone">> { email?: string | null; phone?: string | null; status?: "ACTIVE" | "INACTIVE"; resetTwoStep?: true }
export interface TwoStepSetup { secret: string; otpauthUrl: string; account: string }
export interface ParentSlip { name: string; phone: string; password: string; children: string[] }
export interface BulkParentsResult { families: number; newAccounts: number; newLinks: number; childrenWithoutMobile: number; phoneUsedByStaff: number; withoutMobile: { name: string; admissionNumber: string }[]; slips: ParentSlip[] }
export interface ExamCreateInput { name: string; term: string; startDate: string; endDate: string; maxMarks: number; subjectIds: string[]; gradeIds: string[] }
export interface BillInput { gradeId?: string; annualAmount: number; installments: { name: string; dueDate: string }[]; dryRun?: boolean }
export interface BillResult { students: number; invoices: number; skipped: number; perStudent: number; perInstallment: number[]; staffWards?: number; staffWardPercent?: number }
