/**
 * Synthetic seed dataset — a copy of frontend/src/lib/mock/data.ts so the API
 * serves the same demo school (same ids, names and numbers) the frontend was
 * built against. Contains NO real personal data.
 */
import type {
  AcademicYear, AdmissionApplication, ApprovalRequest, AuditEvent, Book, BookIssue, CalendarEvent,
  Department, Designation, Enrollment, Exam, FeeComponent, FeeInvoice, Grade, Guardian, Homework,
  LeaveRequest, MarkEntry, Notice, Payment, Section, Staff, Student, StudentGuardianLink, Subject,
  TeachingAssignment, TimetableSlot, TransportRoute, AttendanceMark,
} from "./types";

/* ---------- seeded PRNG ---------- */
let seed = 20261107;
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];
const int = (min: number, max: number) => Math.floor(rnd() * (max - min + 1)) + min;
const pad = (n: number, w = 3) => String(n).padStart(w, "0");
const iso = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (s: string, n: number) => { const d = new Date(s + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return iso(d); };

export const TODAY = "2026-11-07";

const firstM = ["Aarav","Vihaan","Arjun","Sai","Reyansh","Ayaan","Krishna","Ishaan","Shaurya","Atharv","Advait","Pranav","Omkar","Siddharth","Yash","Rohan","Aditya","Tanmay","Parth","Kunal","Soham","Vedant","Harsh","Nikhil","Rudra","Aryan","Dhruv","Kabir","Manas","Tejas"];
const firstF = ["Aadhya","Ananya","Diya","Saanvi","Myra","Ira","Kavya","Anika","Pari","Riya","Sharvari","Gauri","Mrunal","Sakshi","Tanvi","Isha","Shravani","Prachi","Rutuja","Siya","Avni","Mahi","Navya","Nidhi","Pooja","Sneha","Vaidehi","Anushka","Janhavi","Aarohi"];
const last = ["Shah","Jain","Patil","Deshmukh","Kulkarni","Joshi","Pawar","Shinde","Gandhi","Doshi","Mehta","Kadam","Jadhav","More","Gaikwad","Chavan","Bhosale","Sawant","Kale","Mane","Salunkhe","Gujar","Phadtare","Lunawat","Bora","Sancheti"];
const parentM = ["Rajesh","Sunil","Mahesh","Sanjay","Prakash","Vijay","Anil","Rahul","Amit","Sachin","Nitin","Ganesh","Santosh","Mukesh","Ashok"];
const parentF = ["Sunita","Kavita","Anjali","Swati","Priya","Manisha","Seema","Neha","Vaishali","Jyoti","Smita","Rupali","Archana","Deepa","Varsha"];
const occupations = ["Business","Farmer","Engineer","Teacher","Doctor","Government Service","Bank Officer","Shop Owner","Advocate","Homemaker","IT Professional","Contractor"];
const cities = ["Jaysingpur","Kolhapur","Ichalkaranji","Shirol","Sangli","Ankali","Udgaon"];
const areas = ["Vidyanagari","MIDC Road","Bhigwan Road","Station Road","Kasba Peth","Sinhagad Nagar","Tandulwadi","Ashok Nagar","Pragati Nagar"];

/* ---------- academics ---------- */
export const academicYears: AcademicYear[] = [
  { id: "ay-2025", label: "2025-26", startDate: "2025-06-09", endDate: "2026-04-30", status: "INACTIVE" },
  { id: "ay-2026", label: "2026-27", startDate: "2026-06-08", endDate: "2027-04-30", status: "ACTIVE", isCurrent: true },
];
const AY = "ay-2026";

const gradeNames = ["Nursery","Jr. KG","Sr. KG","Class 1","Class 2","Class 3","Class 4","Class 5","Class 6","Class 7","Class 8","Class 9","Class 10"];
export const grades: Grade[] = gradeNames.map((name, i) => ({ id: `g-${i}`, academicYearId: AY, name, displayOrder: i, status: "ACTIVE" }));

export const sections: Section[] = grades.flatMap((g, gi) =>
  (gi >= 8 ? ["A", "B", "C"] : ["A", "B"]).map((s, si) => ({
    id: `sec-${gi}-${s}`, academicYearId: AY, gradeId: g.id, name: s,
    room: `${gi < 3 ? "K" : gi < 8 ? "P" : "S"}-${100 * (Math.floor(gi / 4) + 1) + gi * 2 + si}`,
    capacity: gi < 3 ? 30 : 40, status: "ACTIVE" as const,
  })),
);

export const subjects: Subject[] = [
  ["ENG","English","LANGUAGE"],["MAR","Marathi","LANGUAGE"],["HIN","Hindi","LANGUAGE"],["MAT","Mathematics","CORE"],
  ["SCI","Science","CORE"],["SST","Social Studies","CORE"],["CSC","Computer Science","ELECTIVE"],["EVS","Environmental Studies","CORE"],
  ["ART","Art & Craft","ACTIVITY"],["PED","Physical Education","ACTIVITY"],
].map(([code, name, kind]) => ({ id: `sub-${code}`, academicYearId: AY, code, name, kind: kind as Subject["kind"], status: "ACTIVE" }));
export const examSubjects = ["sub-ENG", "sub-MAR", "sub-HIN", "sub-MAT", "sub-SCI", "sub-SST"];

/* ---------- people ---------- */
export const departments: Department[] = ["Languages","Mathematics","Science","Social Sciences","Computer","Arts & Sports","Pre-Primary","Administration","Accounts"]
  .map((name, i) => ({ id: `dep-${i}`, name, status: "ACTIVE" }));
export const designations: Designation[] = ["Principal","Vice Principal","Head of Department","Senior Teacher","Teacher","Assistant Teacher","Coordinator","Accountant","Office Clerk","Librarian","Lab Assistant"]
  .map((name, i) => ({ id: `des-${i}`, name, status: "ACTIVE" }));

const staffSeed: [string, "M" | "F", number, number, string][] = [
  ["Mrs. Meera Kulkarni","F",0,7,"M.Sc., B.Ed."],["Suresh Patil","M",1,1,"M.Sc., B.Ed."],
  ["Anita Deshmukh","F",2,0,"M.A. English, B.Ed."],["Rakesh Joshi","M",2,1,"M.Sc. Maths, B.Ed."],["Sneha Gandhi","F",2,2,"M.Sc. Physics, B.Ed."],
  ["Prashant Pawar","M",2,3,"M.A. History, B.Ed."],["Kiran Shah","F",6,6,"Montessori Diploma"],["Vikram Shinde","M",2,4,"MCA"],
  ["Pooja Mehta","F",3,0,"M.A. Marathi, B.Ed."],["Amol Kadam","M",3,1,"B.Sc., B.Ed."],["Rupali Jadhav","F",3,2,"M.Sc. Chemistry, B.Ed."],
  ["Nilesh More","M",3,5,"B.P.Ed."],["Swati Gaikwad","F",4,0,"M.A. Hindi, B.Ed."],["Ajay Chavan","M",4,1,"B.Sc. Maths, B.Ed."],
  ["Deepali Bhosale","F",4,2,"B.Sc. Biology, B.Ed."],["Sandeep Sawant","M",4,3,"B.A. Geography, B.Ed."],["Manasi Kale","F",4,0,"B.A. English, B.Ed."],
  ["Harshad Mane","M",4,4,"B.Sc. IT"],["Varsha Salunkhe","F",4,5,"B.F.A."],["Komal Doshi","F",5,6,"NTT"],["Shital Gujar","F",5,6,"NTT"],
  ["Pravin Lunawat","M",7,7,"M.Com."],["Neha Bora","F",8,7,"B.Com."],["Ganesh Phadtare","M",8,7,"B.A."],["Smita Sancheti","F",9,2,"B.Lib."],
  ["Rahul Jain","M",10,2,"B.Sc."],["Priya Joshi","F",4,1,"M.Sc. Maths, B.Ed."],["Ashwini Patil","F",4,0,"M.A. English, B.Ed."],
  ["Mahesh Kulkarni","M",4,2,"M.Sc. Physics, B.Ed."],["Tejal Shah","F",4,3,"M.A. Economics, B.Ed."],["Rohit Deshmukh","M",4,1,"B.Sc., B.Ed."],
  ["Kavita Pawar","F",5,6,"D.Ed."],["Sachin Jadhav","M",4,4,"BCA, B.Ed."],["Mrunal Kadam","F",4,0,"M.A. Marathi, B.Ed."],
];
export const staff: Staff[] = staffSeed.map(([fullName, gender, des, dep, qualification], i) => {
  const teach = ![7, 8, 9, 10].includes(des) && des !== 0;
  return {
    id: `st-${pad(i + 1)}`, staffCode: `AES-${pad(i + 101, 4)}`, fullName, gender,
    employmentType: i % 9 === 8 ? "CONTRACT" : "PERMANENT",
    joiningDate: `${2008 + (i % 17)}-${pad(int(1, 12), 2)}-${pad(int(1, 28), 2)}`,
    canTeach: teach, departmentId: `dep-${des === 7 || des === 8 ? (des === 7 ? 8 : 7) : dep}`, designationId: `des-${des}`,
    email: `${fullName.replace(/^(Dr|Mrs|Mr). /, "").toLowerCase().replace(/[^a-z ]/g, "").split(" ").join(".")}@aasiom.in`,
    phone: `+91 9${int(100000000, 999999999)}`, qualification, experienceYears: int(2, 26),
    monthlySalary: des === 0 ? 115000 : des <= 2 ? int(68000, 82000) : des <= 5 ? int(32000, 58000) : int(22000, 38000),
    status: i === 33 ? "INACTIVE" : "ACTIVE",
  };
});
const teachers = staff.filter((s) => s.canTeach && s.status === "ACTIVE");

/* ---------- students, guardians, enrollments ---------- */
export const students: Student[] = [];
export const guardians: Guardian[] = [];
export const links: StudentGuardianLink[] = [];
export const enrollments: Enrollment[] = [];
let sn = 0;
for (const sec of sections) {
  const gi = Number(sec.gradeId.split("-")[1]);
  const count = int(gi < 3 ? 20 : 26, gi < 3 ? 26 : 36);
  for (let r = 1; r <= count; r++) {
    sn++;
    const gender: "M" | "F" = rnd() > 0.48 ? "M" : "F";
    const ln = pick(last);
    const id = `stu-${pad(sn, 4)}`;
    const birthYear = 2026 - (gi + 3) - (rnd() > 0.7 ? 1 : 0);
    students.push({
      id, gender, fullName: `${pick(gender === "M" ? firstM : firstF)} ${ln}`,
      admissionNumber: `AES/${2026 - Math.min(gi, int(0, gi))}/${pad(sn, 4)}`,
      dateOfBirth: `${birthYear}-${pad(int(1, 12), 2)}-${pad(int(1, 28), 2)}`,
      status: "ACTIVE", bloodGroup: pick(["A+","B+","O+","AB+","O-","B-","A-"]),
      category: pick(["General","General","OBC","OBC","SC","ST","NT","VJNT"]), religion: pick(["Hindu","Hindu","Hindu","Jain","Jain","Muslim","Buddhist","Christian"]),
      address: `${int(1, 240)}, ${pick(areas)}`, city: pick(cities),
      admissionDate: `${2026 - Math.min(gi, int(0, gi))}-06-${pad(int(1, 20), 2)}`,
    });
    const fId = `gu-${pad(sn * 2 - 1, 4)}`, mId = `gu-${pad(sn * 2, 4)}`;
    const fName = `${pick(parentM)} ${ln}`, mName = `${pick(parentF)} ${ln}`;
    guardians.push(
      { id: fId, fullName: fName, phone: `+91 9${int(100000000, 999999999)}`, email: `${fName.toLowerCase().replace(" ", ".")}${sn}@mail.com`, occupation: pick(occupations), status: "ACTIVE" },
      { id: mId, fullName: mName, phone: `+91 8${int(100000000, 999999999)}`, email: rnd() > 0.4 ? `${mName.toLowerCase().replace(" ", ".")}${sn}@mail.com` : undefined, occupation: pick(occupations), status: "ACTIVE" },
    );
    const fatherPrimary = rnd() > 0.35;
    links.push(
      { studentId: id, guardianId: fId, relationship: "FATHER", isPrimary: fatherPrimary, status: "ACTIVE" },
      { studentId: id, guardianId: mId, relationship: "MOTHER", isPrimary: !fatherPrimary, status: "ACTIVE" },
    );
    enrollments.push({
      id: `enr-${pad(sn, 4)}`, studentId: id, academicYearId: AY, gradeId: sec.gradeId, sectionId: sec.id,
      enrollmentNumber: `EN26-${pad(sn, 4)}`, rollNumber: r, startDate: "2026-06-08", status: "ACTIVE",
    });
  }
}
// a few withdrawn students for realism
for (const k of [17, 88, 203]) {
  const e = enrollments[k];
  if (e) { e.status = "WITHDRAWN"; e.endDate = "2026-09-30"; students[k].status = "INACTIVE"; }
}

/* ---------- teaching assignments & timetable ---------- */
export const assignments: TeachingAssignment[] = [];
export const timetable: TimetableSlot[] = [];
const subjectsForGrade = (gi: number) =>
  gi < 3 ? ["sub-ENG","sub-MAR","sub-MAT","sub-EVS","sub-ART","sub-PED"]
  : gi < 8 ? ["sub-ENG","sub-MAR","sub-HIN","sub-MAT","sub-EVS","sub-CSC","sub-ART","sub-PED"]
  : ["sub-ENG","sub-MAR","sub-HIN","sub-MAT","sub-SCI","sub-SST","sub-CSC","sub-PED"];
let ai = 0;
// Subject teachers come from the matching department; pre-primary sections use pre-primary staff.
const deptForSubject: Record<string, string> = { "sub-ENG": "dep-0", "sub-MAR": "dep-0", "sub-HIN": "dep-0", "sub-MAT": "dep-1", "sub-SCI": "dep-2", "sub-EVS": "dep-2", "sub-SST": "dep-3", "sub-CSC": "dep-4", "sub-ART": "dep-5", "sub-PED": "dep-5" };
const pool = (dep: string) => { const t = teachers.filter((x) => x.departmentId === dep); return t.length ? t : teachers; };
const rot: Record<string, number> = {};
const nextFrom = (dep: string) => { const p = pool(dep); rot[dep] = ((rot[dep] ?? -1) + 1) % p.length; return p[rot[dep]]; };
const classTeacherPool = teachers.filter((t) => t.designationId !== "des-1");
sections.forEach((sec, idx) => {
  const gi = Number(sec.gradeId.split("-")[1]);
  const ct = gi < 3 ? nextFrom("dep-6") : classTeacherPool[idx % classTeacherPool.length];
  assignments.push({ id: `ta-${++ai}`, staffId: ct.id, academicYearId: AY, sectionId: sec.id, responsibility: "CLASS_TEACHER", status: "ACTIVE" });
  const subs = subjectsForGrade(gi);
  const subjTeacher: Record<string, string> = {};
  subs.forEach((sub) => {
    const t = gi < 3 && !["sub-ART", "sub-PED"].includes(sub) ? ct : nextFrom(deptForSubject[sub]);
    subjTeacher[sub] = t.id;
    assignments.push({ id: `ta-${++ai}`, staffId: t.id, academicYearId: AY, sectionId: sec.id, subjectId: sub, responsibility: "SUBJECT_TEACHER", status: "ACTIVE" });
  });
  for (let d = 0; d < 6; d++) for (let p = 0; p < (d === 5 ? 4 : 7); p++) {
    const sub = subs[(d * 2 + p + idx) % subs.length];
    timetable.push({ sectionId: sec.id, day: d, period: p, subjectId: sub, staffId: subjTeacher[sub] });
  }
});

/* ---------- attendance (per-student rate + daily school series) ---------- */
export const attendanceRate: Record<string, number> = {};
for (const s of students) attendanceRate[s.id] = Math.min(99.5, Math.max(58, 93 - Math.abs(rnd() * rnd()) * 40 + rnd() * 6));
export const schoolDays: string[] = [];
for (let d = "2026-06-08"; d <= TODAY; d = addDays(d, 1)) {
  const wd = new Date(d + "T00:00:00Z").getUTCDay();
  if (wd !== 0) schoolDays.push(d);
}
let walkS = 93.5, walkT = 95.5;
export const dailyAttendance = schoolDays.slice(-30).map((date) => {
  walkS = Math.min(97.8, Math.max(89.5, walkS + (rnd() - 0.5) * 1.8 + (93.5 - walkS) * 0.15));
  walkT = Math.min(99.2, Math.max(91.5, walkT + (rnd() - 0.5) * 1.4 + (95.5 - walkT) * 0.2));
  return { date, present: +walkS.toFixed(1), staff: +walkT.toFixed(1) };
});
/** Deterministic per-day mark for a student (for calendars & registers). */
export function markFor(studentId: string, date: string): AttendanceMark {
  let x = 2166136261;
  for (const c of studentId + date) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619) >>> 0; }
  x ^= x >>> 13; x = Math.imul(x, 0x5bd1e995) >>> 0; x ^= x >>> 15;
  const h = (x >>> 0) / 4294967296;
  const rate = attendanceRate[studentId] ?? 90;
  if (new Date(date + "T00:00:00Z").getUTCDay() === 0) return "H";
  if (h * 100 < rate - 3) return "P";
  if (h * 100 < rate) return "L";
  return "A";
}

/* ---------- fees ---------- */
export const feeComponents: FeeComponent[] = [
  { id: "fc-1", name: "Tuition Fee", amount: 28000, frequency: "ANNUAL", optional: false },
  { id: "fc-2", name: "Admission Fee", amount: 5000, frequency: "ONE_TIME", optional: false },
  { id: "fc-3", name: "Computer Lab", amount: 3000, frequency: "ANNUAL", optional: false },
  { id: "fc-4", name: "Sports & Activities", amount: 2500, frequency: "ANNUAL", optional: false },
  { id: "fc-5", name: "Exam Fee", amount: 1500, frequency: "TERM", optional: false },
  { id: "fc-6", name: "Transport", amount: 12000, frequency: "ANNUAL", optional: true },
  { id: "fc-7", name: "Library", amount: 1000, frequency: "ANNUAL", optional: false },
];
export const feeInvoices: FeeInvoice[] = [];
export const payments: Payment[] = [];
const installments = [
  { name: "Installment 1", due: "2026-06-30" }, { name: "Installment 2", due: "2026-09-30" },
  { name: "Installment 3", due: "2026-12-31" },
];
let rc = 0;
const collectors = ["Pravin Lunawat", "Neha Bora"];
for (const s of students) {
  const e = enrollments.find((x) => x.studentId === s.id)!;
  const gi = Number(e.gradeId.split("-")[1]);
  const annual = (gi < 3 ? 30000 : gi < 8 ? 36000 : 42000) + (rnd() > 0.7 ? 12000 : 0);
  const conc = rnd() > 0.88 ? Math.round(annual * pick([0.1, 0.15, 0.25]) / 100) * 100 : 0;
  const payer = rnd();
  installments.forEach((ins, k) => {
    const amount = Math.round(annual / 3);
    const concession = Math.round(conc / 3);
    const net = amount - concession;
    let paid = 0;
    if (k === 0) paid = payer > 0.04 ? net : 0;
    else if (k === 1) paid = payer > 0.2 ? net : payer > 0.12 ? Math.round(net / 2) : 0;
    else paid = payer > 0.75 ? net : 0;
    const overdue = ins.due < TODAY;
    const status: FeeInvoice["status"] = paid >= net ? "PAID" : paid > 0 ? "PARTIAL" : overdue ? "OVERDUE" : "PENDING";
    const inv: FeeInvoice = { id: `inv-${s.id}-${k + 1}`, studentId: s.id, installment: ins.name, dueDate: ins.due, amount, concession, paid, status };
    feeInvoices.push(inv);
    if (paid > 0) {
      payments.push({
        id: `pay-${++rc}`, receiptNo: `RCPT/26/${pad(rc, 5)}`, studentId: s.id, invoiceId: inv.id, amount: paid,
        mode: pick(["UPI","UPI","UPI","CASH","CARD","NET_BANKING","CHEQUE"]),
        date: k === 2 ? addDays("2026-10-01", int(0, 37)) : addDays(ins.due, -int(0, 25)), collectedBy: pick(collectors),
      });
    }
  });
}
payments.sort((a, b) => (a.date < b.date ? 1 : -1));

/* ---------- exams & marks ---------- */
export const exams: Exam[] = [
  { id: "ex-1", name: "Unit Test 1", term: "Term 1", startDate: "2026-07-20", endDate: "2026-07-25", maxMarks: 25, status: "PUBLISHED" },
  { id: "ex-2", name: "First Terminal", term: "Term 1", startDate: "2026-10-05", endDate: "2026-10-15", maxMarks: 100, status: "PUBLISHED" },
  { id: "ex-3", name: "Unit Test 2", term: "Term 2", startDate: "2026-11-02", endDate: "2026-11-06", maxMarks: 25, status: "MARKS_ENTRY" },
  { id: "ex-4", name: "Annual Examination", term: "Term 2", startDate: "2027-03-08", endDate: "2027-03-22", maxMarks: 100, status: "SCHEDULED" },
];
const ability: Record<string, number> = {};
for (const s of students) ability[s.id] = 0.45 + rnd() * 0.5;
export const marks: MarkEntry[] = [];
for (const ex of exams.filter((e) => e.status !== "SCHEDULED")) {
  for (const s of students) {
    const e = enrollments.find((x) => x.studentId === s.id)!;
    if (Number(e.gradeId.split("-")[1]) < 3) continue;
    for (const sub of examSubjects) {
      const v = Math.max(0.2, Math.min(1, ability[s.id] + (rnd() - 0.5) * 0.25));
      marks.push({ examId: ex.id, studentId: s.id, subjectId: sub, max: ex.maxMarks, obtained: ex.status === "MARKS_ENTRY" && rnd() > 0.55 ? null : Math.round(v * ex.maxMarks) });
    }
  }
}

/* ---------- communication ---------- */
export const notices: Notice[] = [
  { id: "n-1", title: "Diwali vacation: 9–18 November", body: "School will remain closed for Diwali vacation from Monday 9 November to Wednesday 18 November 2026. Classes resume on Thursday 19 November. Wishing all families a happy and safe Diwali.", category: "HOLIDAY", audience: ["ALL"], date: "2026-11-05", author: "Principal's Office", pinned: true },
  { id: "n-2", title: "Unit Test 2 marks entry closes 12 November", body: "All subject teachers must complete Unit Test 2 marks entry by 12 November. Class teachers will review and lock section results thereafter.", category: "ACADEMIC", audience: ["STAFF"], date: "2026-11-06", author: "Exam Cell" },
  { id: "n-3", title: "Installment 3 fee reminder", body: "Installment 3 for AY 2026-27 is due on 31 December 2026. Pay online through the parent portal using UPI, card or net banking, or at the school accounts office.", category: "FEES", audience: ["PARENTS"], date: "2026-11-03", author: "Accounts Office" },
  { id: "n-4", title: "Annual Sports Meet — registrations open", body: "Registrations for the Annual Sports Meet (5–7 December) are open. Students can register with their PE teacher by 25 November.", category: "EVENT", audience: ["STUDENTS","PARENTS"], date: "2026-11-02", author: "Sports Department" },
  { id: "n-5", title: "Parent–Teacher Meeting on 21 November", body: "PTM for Classes 1 to 10 will be held on Saturday 21 November from 9:00 AM to 1:00 PM. First Terminal report cards will be shared.", category: "ACADEMIC", audience: ["PARENTS"], date: "2026-10-30", author: "Principal's Office" },
  { id: "n-6", title: "Science Exhibition 2026", body: "Inter-house Science Exhibition will be held on 15 January. Teams of 3–4 students from Classes 6–10 can submit project abstracts to their science teacher.", category: "EVENT", audience: ["STUDENTS"], date: "2026-10-28", author: "Science Department" },
  { id: "n-7", title: "Staff training: new ERP portal", body: "A hands-on session on the new School OS portal for all teaching and non-teaching staff will be held in the AV room on 20 November at 2:30 PM.", category: "GENERAL", audience: ["STAFF"], date: "2026-10-26", author: "Administration" },
];

export const homework: Homework[] = (() => {
  const titles: Record<string, string[]> = {
    "sub-MAT": ["Exercise 5.2 — Linear equations", "Worksheet: Fractions & decimals", "Practice set: Area & perimeter"],
    "sub-SCI": ["Draw and label the human heart", "Lab record: Acids & bases", "Chapter 7 question bank"],
    "sub-ENG": ["Essay: My favourite festival", "Grammar: Reported speech", "Read Chapter 4 and summarise"],
    "sub-MAR": ["निबंध: माझी शाळा", "कविता पाठांतर", "व्याकरण सराव"],
    "sub-HIN": ["पत्र लेखन", "पाठ 6 प्रश्नोत्तर", "मुहावरे अभ्यास"],
    "sub-SST": ["Map work: Rivers of India", "Project: Local self-government", "Timeline: Maratha empire"],
    "sub-EVS": ["Plant a seed and record growth", "Chart: Means of transport", "Our neighbourhood worksheet"],
    "sub-CSC": ["Create a slideshow on your hobby", "Scratch: animate a sprite", "Typing practice 15 min"],
  };
  const out: Homework[] = [];
  let k = 0;
  for (const sec of sections) {
    const subs = subjectsForGrade(Number(sec.gradeId.split("-")[1])).filter((s) => titles[s]);
    for (let j = 0; j < 4; j++) {
      const sub = subs[(j + k) % subs.length];
      const ta = assignments.find((a) => a.sectionId === sec.id && a.subjectId === sub);
      const assignedOn = addDays(TODAY, -int(0, 9));
      const total = enrollments.filter((e) => e.sectionId === sec.id && e.status === "ACTIVE").length;
      const due = addDays(assignedOn, int(2, 7));
      out.push({
        id: `hw-${++k}`, sectionId: sec.id, subjectId: sub, title: titles[sub][j % 3],
        description: "Complete neatly in your notebook. Submit on or before the due date.",
        assignedOn, dueDate: due, assignedBy: ta?.staffId ?? teachers[0].id,
        submitted: due < TODAY ? total - int(0, 4) : int(0, total), total,
      });
    }
  }
  return out;
})();

/* ---------- approvals, leave, admissions ---------- */
export const leaveRequests: LeaveRequest[] = [
  { id: "lv-1", staffId: "st-009", from: "2026-11-10", to: "2026-11-11", kind: "CASUAL", reason: "Family function", status: "PENDING" },
  { id: "lv-2", staffId: "st-014", from: "2026-11-07", to: "2026-11-07", kind: "SICK", reason: "Fever", status: "APPROVED" },
  { id: "lv-3", staffId: "st-021", from: "2026-11-19", to: "2026-11-21", kind: "EARNED", reason: "Travel to hometown", status: "PENDING" },
  { id: "lv-4", staffId: "st-005", from: "2026-11-12", to: "2026-11-12", kind: "DUTY", reason: "Board moderation duty", status: "PENDING" },
];

export const approvals: ApprovalRequest[] = [
  { id: "ap-1", type: "LEAVE", title: "Casual leave — Pooja Mehta", requestedBy: "Pooja Mehta", requestedAt: "2026-11-06T09:12:00", details: "10–11 Nov · Family function · Substitute: Mrunal Kadam", status: "PENDING", priority: "NORMAL" },
  { id: "ap-2", type: "CONCESSION", title: "Fee concession 25% — Sharvari Pawar (Class 7-B)", requestedBy: "Pravin Lunawat", requestedAt: "2026-11-05T15:40:00", details: "Sibling concession + single-parent household. Annual impact ₹9,000.", amount: 9000, status: "PENDING", priority: "HIGH" },
  { id: "ap-3", type: "TEACHER_MOVEMENT", title: "Movement — Rupali Jadhav to District Science Fair", requestedBy: "Rupali Jadhav", requestedAt: "2026-11-06T11:05:00", details: "12 Nov, 10:00–16:00 with 6 students. Periods to be substituted: 4.", status: "PENDING", priority: "NORMAL" },
  { id: "ap-4", type: "RESULT_PUBLISH", title: "Publish Unit Test 2 results — Class 9", requestedBy: "Exam Cell", requestedAt: "2026-11-07T08:30:00", details: "All 3 sections · marks entry 100% · moderation complete", status: "PENDING", priority: "HIGH" },
  { id: "ap-5", type: "CERTIFICATE", title: "Bonafide certificate — Aarav Shah (Class 10-A)", requestedBy: "Office Clerk", requestedAt: "2026-11-06T13:20:00", details: "Purpose: Scholarship application", status: "PENDING", priority: "LOW" },
  { id: "ap-6", type: "USER_ACCESS", title: "New staff portal account — Sachin Jadhav", requestedBy: "Administration", requestedAt: "2026-11-04T10:00:00", details: "Role: TEACHER · Sections: 8-A, 8-B (Computer Science)", status: "PENDING", priority: "NORMAL" },
  { id: "ap-7", type: "LEAVE", title: "Earned leave — Komal Doshi", requestedBy: "Komal Doshi", requestedAt: "2026-11-03T08:10:00", details: "19–21 Nov · Travel", status: "APPROVED", priority: "NORMAL" },
  { id: "ap-8", type: "CONCESSION", title: "Fee concession 10% — Rohan Kadam (Class 4-A)", requestedBy: "Neha Bora", requestedAt: "2026-11-01T12:00:00", details: "Staff ward concession", amount: 3600, status: "REJECTED", priority: "LOW" },
];

export const admissions: AdmissionApplication[] = (() => {
  const stages: AdmissionApplication["stage"][] = ["INQUIRY","INQUIRY","INQUIRY","INQUIRY","APPLICATION","APPLICATION","APPLICATION","VERIFICATION","VERIFICATION","DECISION","ENROLLED","ENROLLED"];
  return Array.from({ length: 34 }, (_, i) => {
    const g: "M" | "F" = rnd() > 0.5 ? "M" : "F"; const ln = pick(last);
    return {
      id: `adm-${pad(i + 1)}`, applicantName: `${pick(g === "M" ? firstM : firstF)} ${ln}`,
      gradeApplied: pick(["Nursery","Nursery","Jr. KG","Class 1","Class 1","Class 5","Class 8","Class 9"]),
      guardianName: `${pick(parentM)} ${ln}`, phone: `+91 9${int(100000000, 999999999)}`,
      stage: stages[i % stages.length], source: pick(["WALK_IN","WEBSITE","WEBSITE","REFERRAL","SOCIAL"]),
      createdAt: addDays(TODAY, -int(0, 40)),
      // SRS ADM-01 / REG-03: no screening score is seeded. RTE s.13 prohibits screening for
      // admission, and the school has opted no stage in (see common/stages.ts).
      score: undefined,
    };
  });
})();

/* ---------- calendar ---------- */
export const events: CalendarEvent[] = [
  { id: "ev-1", title: "Diwali vacation", date: "2026-11-09", endDate: "2026-11-18", kind: "HOLIDAY" },
  { id: "ev-2", title: "Unit Test 2 marks entry deadline", date: "2026-11-12", kind: "DEADLINE" },
  { id: "ev-3", title: "Staff ERP training", date: "2026-11-20", kind: "MEETING" },
  { id: "ev-4", title: "Parent–Teacher Meeting", date: "2026-11-21", kind: "MEETING" },
  { id: "ev-5", title: "Sports registration closes", date: "2026-11-25", kind: "DEADLINE" },
  { id: "ev-6", title: "Annual Sports Meet", date: "2026-12-05", endDate: "2026-12-07", kind: "EVENT" },
  { id: "ev-7", title: "Christmas", date: "2026-12-25", kind: "HOLIDAY" },
  { id: "ev-8", title: "Installment 3 due", date: "2026-12-31", kind: "DEADLINE" },
  { id: "ev-9", title: "Unit Test 2", date: "2026-11-02", endDate: "2026-11-06", kind: "EXAM" },
  { id: "ev-10", title: "Founder's Day", date: "2026-11-27", kind: "EVENT" },
  { id: "ev-11", title: "Guru Nanak Jayanti", date: "2026-11-24", kind: "HOLIDAY" },
  { id: "ev-12", title: "Board of Management meeting", date: "2026-11-28", kind: "MEETING" },
];

/* ---------- library & transport ---------- */
export const books: Book[] = [
  ["Wings of Fire","A. P. J. Abdul Kalam","Biography"],["Shyamchi Aai","Sane Guruji","Marathi Literature"],["The Jungle Book","Rudyard Kipling","Fiction"],
  ["Malgudi Days","R. K. Narayan","Fiction"],["A Brief History of Time","Stephen Hawking","Science"],["Panchatantra","Vishnu Sharma","Stories"],
  ["The Story of My Experiments with Truth","M. K. Gandhi","Biography"],["NCERT Mathematics Exemplar X","NCERT","Reference"],["Gitanjali","Rabindranath Tagore","Poetry"],
  ["Ignited Minds","A. P. J. Abdul Kalam","Inspiration"],["Mrityunjay","Shivaji Sawant","Marathi Literature"],["Harry Potter and the Philosopher's Stone","J. K. Rowling","Fiction"],
  ["Oxford Student Atlas","Oxford","Reference"],["The Diary of a Young Girl","Anne Frank","Biography"],["Swami and Friends","R. K. Narayan","Fiction"],
].map(([title, author, category], i) => {
  const copies = int(2, 12);
  return { id: `bk-${i + 1}`, title, author, category, copies, available: int(0, copies), isbn: `978-81-${int(1000, 9999)}-${int(100, 999)}-${int(0, 9)}` };
});
export const bookIssues: BookIssue[] = Array.from({ length: 24 }, (_, i) => {
  const issuedOn = addDays(TODAY, -int(1, 30));
  return { id: `bi-${i + 1}`, bookId: `bk-${int(1, 15)}`, studentId: students[int(80, students.length - 1)].id, issuedOn, dueOn: addDays(issuedOn, 14), returnedOn: rnd() > 0.55 ? addDays(issuedOn, int(3, 13)) : undefined };
});

export const routes: TransportRoute[] = [
  { id: "rt-1", name: "Route 1 — Jaysingpur City", vehicleNo: "MH-42-B-1101", driver: "Dattatray Gaikwad", driverPhone: "+91 9822001101", capacity: 40, students: 36, status: "AT_SCHOOL", stops: [{ name: "Bhigwan Chowk", time: "07:05" }, { name: "Station Road", time: "07:15" }, { name: "Kasba Peth", time: "07:25" }, { name: "School", time: "07:45" }] },
  { id: "rt-2", name: "Route 2 — MIDC", vehicleNo: "MH-42-B-1102", driver: "Shankar More", driverPhone: "+91 9822001102", capacity: 40, students: 31, status: "AT_SCHOOL", stops: [{ name: "MIDC Gate", time: "06:55" }, { name: "Ashok Nagar", time: "07:10" }, { name: "Pragati Nagar", time: "07:22" }, { name: "School", time: "07:45" }] },
  { id: "rt-3", name: "Route 3 — Malegaon", vehicleNo: "MH-42-B-1203", driver: "Vitthal Jadhav", driverPhone: "+91 9822001203", capacity: 32, students: 29, status: "IDLE", stops: [{ name: "Malegaon Bk.", time: "06:40" }, { name: "Shardanagar", time: "07:00" }, { name: "Vidyanagari", time: "07:30" }, { name: "School", time: "07:45" }] },
  { id: "rt-4", name: "Route 4 — Jejuri Road", vehicleNo: "MH-42-B-1304", driver: "Bapu Shinde", driverPhone: "+91 9822001304", capacity: 50, students: 44, status: "ON_ROUTE", stops: [{ name: "Jejuri Naka", time: "06:35" }, { name: "Morgaon Phata", time: "06:55" }, { name: "Tandulwadi", time: "07:25" }, { name: "School", time: "07:45" }] },
];

/* ---------- audit ---------- */
export const auditEvents: AuditEvent[] = [
  ["2026-11-07T09:42:11","Admin Office","PAYMENT","fee_payment","Recorded ₹12,000 via UPI for AES/2026/0412"],
  ["2026-11-07T09:30:02","Admin Office","UPDATE","student","Updated guardian phone for Kavya Jadhav"],
  ["2026-11-07T09:15:48","Admin Office","CREATE","enrollment","Enrolled Ira Mehta into Class 3-B (EN26-0518)"],
  ["2026-11-07T08:58:20","Admin Office","LOGIN","session","Signed in from school-office device"],
  ["2026-11-06T17:22:05","Mrs. Meera Kulkarni","APPROVE","approval","Approved earned leave for Komal Doshi"],
  ["2026-11-06T16:01:44","Admin Office","PRINT","document","Printed bonafide certificate for Soham Patil"],
  ["2026-11-06T14:12:31","Admin Office","CREATE","teaching_assignment","Assigned Harshad Mane as subject teacher (CSC) to 8-C"],
  ["2026-11-06T11:40:10","Admin Office","ARCHIVE","designation","Archived designation 'Peon (temp)'"],
  ["2026-11-05T15:41:02","Pravin Lunawat","CREATE","approval","Requested 25% concession for Sharvari Pawar"],
  ["2026-11-05T10:05:19","Admin Office","UPDATE","section","Changed room of 9-C to S-318"],
  ["2026-11-04T12:30:00","Admin Office","REJECT","approval","Rejected concession for Rohan Kadam"],
  ["2026-11-04T09:00:51","Admin Office","CREATE","staff","Added staff Sachin Jadhav (AES-0133)"],
].map(([at, actor, action, entity, summary], i) => ({ id: `au-${i + 1}`, at, actor, action: action as AuditEvent["action"], entity, summary, ip: `10.0.0.${20 + (i % 7)}` }));
