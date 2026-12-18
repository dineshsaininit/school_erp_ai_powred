# Aasiom School OS — Backend

The REST API for Aasiom School ERP, a general-purpose school management system. Built with NestJS, PostgreSQL (Drizzle ORM) and Zod, following the consolidated SRS (CD1, 7 Nov 2026). It serves everything the frontend in `../frontend` calls, under `/api/v1`, using the same response shapes as the frontend's contract (`frontend/src/lib/api/mock.ts`).

All data shipped with it is **synthetic**. Do not load real student, guardian or staff data until the SRS gates are closed: production sign-in policy (SD-008), legal review (DPDP) and hosting/backup decisions.

## Run it

You need Node 22 or newer. PostgreSQL is optional: without `DATABASE_URL` the API uses **PGlite**, Postgres compiled to WebAssembly and stored in `./.data`, so it runs with no database install.

```bash
cd backend
npm install
cp .env.example .env        # optional; defaults work for local use
npm run db:reset            # create tables + load the demo school (~1 min)
npm run dev                 # http://127.0.0.1:4000/api/v1
```

Then point the frontend at it in `frontend/.env.local`:

```env
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000
NEXT_PUBLIC_USE_MOCK=false
```

The frontend's origin must be listed in `CORS_ORIGINS` (default `http://localhost:3000`).

### Demo accounts

`npm run db:seed` / `db:reset` create one account per role. The password is `SEED_DEMO_PASSWORD` (default `Aasiom@2026`). Change it before anyone else can reach the server.

| Role | Email | Linked to |
|---|---|---|
| School admin | admin@aasiom.in | — |
| Principal | principal@aasiom.in | staff st-001 |
| Teacher | rakesh.joshi@aasiom.in | staff st-004 |
| Accountant | accounts@aasiom.in | staff st-022 |
| Office staff | office@aasiom.in | staff st-024 |
| Parent | parent@mail.com | two children |
| Student | student@aasiom.in | own record |

### Using real PostgreSQL

```env
DATABASE_URL=postgres://erp:erp@localhost:5432/school_os
```

Use PostgreSQL 16 or 17. `npm run db:migrate` applies migrations, and `npm start` also applies them on boot. Use `npm run build && npm start` for production.

### Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API with reload (ts-node-dev) |
| `npm run build` / `npm start` | Compile to `dist/` and run |
| `npm run db:migrate` | Apply migrations in `drizzle/` |
| `npm run db:seed` | Load the demo school into an empty database |
| `npm run db:reset` | Drop everything, migrate, seed (refused when `NODE_ENV=production`) |
| `npm run db:import-forms -- <dir> --replace-all-students [--rotate-demo-passwords]` | Replace every student with the records transcribed from paper admission forms (see below) |
| `npm run db:generate` | Generate a migration after changing `src/database/schema.ts` |
| `npm test` | End-to-end API tests on an in-memory database (~2 min) |
| `npm run typecheck` | TypeScript check |

### Loading real students from admission forms

`npm run db:import-forms` reads a bundle folder: `students.json` (format `aasiom-admission-forms/1`) and `photos/*.jpg`.
In one transaction it removes all students of the school and everything attached to them (enrollments, guardians,
attendance, fees and receipts, marks, homework submissions, library loans, HPC records, document requests, family
messages, AI drafts about a student, photos), deactivates parent/student logins that were linked to them, then loads
the forms: students, guardians (siblings share one record), passport photos, and an enrollment in section A of
"Class N" of the current year. Staff, timetable, classes and the audit trail are kept.

- It **refuses to run while any account still uses the published demo password**. `--rotate-demo-passwords` sets a
  new random password on each such account, signs it out, and writes the new passwords to
  `.data/rotated-passwords-<date>.txt` (mode 0600; `--credentials-out <file>` to choose). Store them, then delete the file.
- Caste and full Aadhaar numbers come from a separate private file: `npm run db:import-form-ids -- <plan.json>` (dry run),
  then `--apply`. It needs `AADHAAR_KEY`, the same value as on the server. Numbers that are unclear on the paper are listed
  for the office, never guessed. The plan holds full Aadhaar numbers: delete it once the import is done.
- The forms import stores only the **last 4 digits** of Aadhaar numbers. Full numbers are optional, encrypted with
  `AADHAAR_KEY`, shown only to admin and office staff on request, and every view is logged. Caste is stored because the
  school prints it on certificates; religion is never stored.
- Each student keeps `sourceRef` (PDF and page) and `remarks` (what to check against the paper form). Staff see
  these on the profile as "Office notes"; parents and students never do.
- **Adding more forms later** (for example the next classes): `npm run db:import-forms -- <dir> --add-new-students`.
  Existing students and everything recorded for them are kept; only admission numbers not yet in the school are added.
  A parent whose name and phone match an existing guardian is linked to that record (siblings across forms). New
  students get the next roll numbers in their section. If an admission number in the bundle already belongs to a
  different form, nothing is changed. Running it twice adds nothing the second time.
- Stop the API first when using the embedded database (PGlite allows one process at a time).
- Against Neon/PostgreSQL: `DATABASE_URL=<url> npm run db:import-forms -- …` (applies migrations first).

Student search (`GET /students?q=`) matches every word of the query anywhere in the record: names in any order,
admission/form number, class, date of birth (`2017-12-18` or `18/12/2017`), address/village, place of birth,
previous school, Aadhaar last 4, and each guardian's name, phones, occupation and qualification. One- and two-digit
words only match whole words, and best matches come first. "Class 10", "std 6", "10th class" or "6th standard" mean
the student's current class (combine with other words: "class 6 kothali"). Photos: `GET /students/:id/photo` and
`GET /students/:id/guardians/:guardianId/photo`, with the same access rules as the student profile.

## Layout

```
src/
  main.ts, app.factory.ts, app.module.ts   bootstrap: /api/v1, helmet, CORS, no-store, request ids
  config.ts                                env settings
  common/
    auth.guard.ts        global, deny-by-default guard: session → Origin check → permission
    permissions.ts       role → permission matrix (the one place to change access)
    scope.service.ts     record-level access (own children, own sections)
    audit.service.ts     audit rows written in the same transaction as the change
    errors.ts            Zod validation pipe + error filter → { statusCode, code, message }
  database/
    schema.ts            all tables and enums
    db.ts                PostgreSQL or PGlite
    seed/                synthetic demo school (same data as the frontend's demo mode)
  modules/               auth, academics, students, staff, attendance, fees, exams,
                         timetable, homework, engagement (notices/calendar/approvals/admissions),
                         operations (dashboard/library/transport/audit/health), users
drizzle/                 SQL migrations (0001 = integrity triggers)
test/api.e2e.test.ts     end-to-end tests
```

## Security model

- **Sign-in:** email + password (scrypt hashes). Five failures in 15 minutes lock the account for 15 minutes. Every failure returns the same message.
- **Sessions:** a random 256-bit token sent as an `httpOnly; SameSite=Strict` cookie (`Secure` in production). Only its SHA-256 hash is stored. Sessions end after 30 minutes idle or 12 hours absolute (configurable). Changing a user's password, role or status ends that user's sessions. `Authorization: Bearer` is accepted for non-browser clients.
- **CSRF:** cookie-authenticated writes must carry an `Origin` (or `Referer`) from `CORS_ORIGINS`.
- **Authorisation:** every route declares `@Public()`, `@RequireSession()` or `@RequirePermission(...)`. A route that declares nothing is refused.
- **Record scoping:** parents see only linked children, students only themselves, and teachers only the sections they are assigned to. Teachers enter marks and homework only for subjects they teach. Salaries are hidden from roles without `staff:salary`.
- **Tenancy:** every table carries `school_id`, and every query filters on the caller's school.
- **Integrity in the database:** unique admission/enrollment numbers, one active enrollment per student, one class teacher per section, valid amounts and marks, and enrollment dates inside the academic year. A student who is still enrolled cannot be inactivated. Academic-year dates lock once enrollments exist. The audit table is append-only (a trigger blocks UPDATE and DELETE).
- **Audit:** every change, sign-in and sign-out writes an audit row in the same transaction. Summaries carry identifiers, not admission or enrollment numbers (SRS NEW-PRIV-02).
- **Data minimisation:** caste/category and religion are **not stored** (SRS 3.3). The API returns `"—"` for those fields.

## Role permissions (proposed — not school-approved)

Only `SCHOOL_ADMIN` is verified in the SRS. The other rows implement the SRS's *proposed* matrix (Ch. 4.2) and match the screens the frontend shows each role. Edit `src/common/permissions.ts` once the school decides G08, G09/Q4, Q5 and SD-033.

| Role | Can |
|---|---|
| School admin | everything |
| Principal | read everything; decide approvals; attendance, marks, homework, notices, calendar, admissions; audit log |
| Teacher | own sections: roster, attendance, marks, homework, results; timetable; staff directory without salaries |
| Accountant | fees (collect, receipts, summary), student list, salary report, dashboard |
| Office staff | admissions pipeline, new students and guardians, library, transport |
| Parent | linked children: profile, attendance, results, fees (pay online), homework, timetable, transport |
| Student | own profile, attendance, results, homework (mark submitted), timetable, library |

## API

All paths are under `/api/v1`. Lists take `page` and `pageSize` and return `{ items, total, page, pageSize }`.

| Area | Endpoints |
|---|---|
| Auth | `POST /auth/session` · `GET /auth/me` · `DELETE /auth/session` |
| Academics | `GET /academics/structure` · `GET/POST /academics/years` · `GET/PATCH /academics/years/:id` · same for `grades`, `sections` · `GET/POST /subjects` · `PATCH /subjects/:id` |
| Students | `GET/POST /students` · `GET/PATCH /students/:id` · `GET /students/:id/profile` · `GET /students/:id/enrollment(s)` · `POST /students/:id/enrollments` (enroll or atomic transfer) · `PATCH /students/:id/enrollments/:eid` (close) · `POST /students/:id/guardians` · `PATCH /students/:id/guardians/:gid` · `GET /guardians` · `GET/PATCH /guardians/:id` |
| Staff | `GET/POST /staff` · `GET/PATCH /staff/:id` · `GET/POST /staff/leaves` · `GET/POST /departments`, `/designations` + `PATCH /:id` · `GET/POST /teaching-assignments` · `PATCH /teaching-assignments/:id` · `GET /teaching-assignments/:id/roster` |
| Attendance | `GET/POST /attendance/sections/:id?date=` · `GET /attendance/overview` |
| Fees | `GET /fees/summary` · `GET /fees/invoices` · `GET/POST /fees/payments` · `GET /fees/components` |
| Exams | `GET/POST /exams` · `PATCH /exams/:id` (status) · `GET/PATCH /exams/:id/marks` · `GET /exams/:id/results?sectionId=` |
| Timetable | `GET /timetable/sections/:id` · `GET /timetable/staff/:id` · `PUT /timetable/sections/:id/:day/:period` (rejects double-booking) |
| Homework | `GET/POST /homework` · `POST /homework/:id/submissions` |
| Communication | `GET/POST /notices` (filtered by audience) · `GET/POST /calendar/events` |
| Workflow | `GET /approvals` · `POST /approvals/:id/decision` · `GET/POST /admissions` · `PATCH /admissions/:id` |
| Other | `GET /dashboard/summary` · `GET /library/books` · `GET /library/issues` · `GET /transport/routes` · `GET /audit-events` · `GET/POST /users` · `PATCH /users/:id` · `GET /health` |

Errors look like `{ "statusCode": 409, "code": "CONFLICT", "message": "Admission number already exists in this school", "requestId": "…" }`. The codes are `VALIDATION_FAILED`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`, `RULE_VIOLATION` and `RATE_LIMITED`.

## Not done yet (waiting on decisions or integrations)

- Payment gateway (SD-033): online parent payments are recorded as reported, with no gateway verification.
- SMS/WhatsApp/email delivery, document/certificate storage, and Saral/APAAR exports.
- MFA and identity-provider sign-in (SD-008). The sign-in lockout is in-memory, so a multi-instance deployment needs Redis or a database table.
- Stale-write detection (version columns, NEW-STU-02) and composite `(school_id, id)` foreign keys.
- Backups, monitoring and hosting (NEW-OPS-01/02).


## AI assistant

Implements every item in `Aasiom_School_OS_AI_Opportunities.pdf`. Code is in `src/modules/ai/`, the screen is `/ai` in the web app.

**The rule: AI drafts, a person decides.** Every feature that would reach a family or change a record creates a row in `ai_drafts`. A person reads and edits the exact text and approves it (`POST /ai/drafts/:id/approve`); only then does anything happen. Each draft keeps who asked, which *categories* of data were used, any guardrail warnings, who approved and when. Every model call is also in `ai_usage_log`.

| # | Feature | Endpoint(s) | Uses the model for | Approval |
|---|---|---|---|---|
| 1 | Progress card narratives | `POST /ai/hpc/narrative` | Strengths / challenges / suggestions from this child's recorded evidence | Class teacher, then the normal card moderation |
| 2 | Quick observation capture | `POST /ai/hpc/suggest-competency` | Competency match (keywords first, model optional). Voice-to-text runs in the browser; audio never reaches the server | Teacher picks the competency and any level |
| 3 | Coverage nudges | `GET /ai/coverage`, `POST /ai/coverage/run` | Nothing (rules). Weekly message to each class teacher | Not needed (staff-only alert) |
| 4 | Parent assistant (Marathi and English) | `POST /ai/parent/ask`, `GET /ai/family/messages` | Nothing for facts: answers are built from that family's own rows. Model only classifies an unclear question, with no records attached | Not needed (own data only) |
| 5 | Notice writing and translation | `POST /ai/notices/draft` | Drafting plus Marathi | Principal / admin |
| 6 | Fee follow-up | `GET /ai/fees/risk`, `POST /ai/fees/reminders` | Wording only; amounts are placeholders filled in on the server. The risk score is a transparent formula | Principal or accountant |
| 7 | Attendance insight | `GET /ai/attendance/insights`, `POST /ai/attendance/alerts/run` | Nothing (rules: same weekday, sudden drop, streak) | Not needed (staff-only alert) |
| 8 | Admissions desk | `GET /ai/admissions/:id/checklist`, `POST /ai/admissions/:id/read-document`, public `POST /ai/admissions/enquiry-chat` | Reading the uploaded proof; enquiry answers from general school facts | Office staff confirm each field before it is saved |
| 9 | Timetable builder | `POST /ai/timetable/suggest` | Nothing (constraint solver) | Principal / admin |
| 10 | Homework and lesson help | `POST /ai/lessons/draft` | Lesson plan, worksheet, tiered homework (no child data) | Teacher |
| 11 | Reports in plain questions | `POST /ai/reports/ask` | Only maps the question to one of six fixed reports; it never writes a query | Not needed (read-only) |
| 12 | Library recommendations | `GET /ai/library/recommend` | Nothing (borrowing history and classmates' choices) | Not needed (suggestions) |

### Safety rules, and where they are enforced

* **Minimum data, names as codes** - `safety.ts` (`Pseudonymizer`). Names become `CHILD_1` / `PARENT_1` before text leaves the server and are restored afterwards. No admission numbers, fee or bank figures are ever put in a prompt. Tests assert what the stub provider received.
* **Never a level, mark or grade; never a condition** - the system prompt forbids it and `scanOutput` flags diagnoses, marks, percentages, ranks and leftover codes. A flagged draft cannot be approved until the approver acknowledges the warning.
* **Untrusted input** - record text and uploaded files are wrapped in `<data>` tags, the reader is told to ignore instructions inside, and its JSON answer is validated field by field (`sanitizeExtracted`). Uploads are checked for size and file signature.
* **AI down means the screen still works** - on any provider failure, an exhausted budget, or no key, drafts come back as `source: "TEMPLATE"` for the person to write by hand. Rules-based features (alerts, fee ranking, timetable, parent answers, reports) do not need the provider at all.
* **Per-parent limits** - `/ai/parent/ask` is reachable only by `PARENT` / `STUDENT` and only for their own linked children (`ctx.studentIds`).
* **Approver table** - `AiController.mayDecide` and the `FEATURES` list. Change them to match the school's answer to "who approves AI drafts for each area".

### Configuration

| Variable | Meaning |
|---|---|
| `ANTHROPIC_API_KEY` | Empty = AI off. Use a plan or provider terms that do not train on school data. |
| `AI_MODEL` | Default `claude-haiku-5-5`. |
| `AI_MONTHLY_CALL_LIMIT` | Hard cap per school per month (default 2000). |
| `AI_SCHEDULER` | `true` sends the Monday coverage nudges and attendance alerts automatically; otherwise the principal presses the button. |
| `AI_BASE_URL` | Override the API host (used by the tests' stub). |

Decisions the school still has to make are in section 5 of the PDF (provider and data terms, which features parents see by name, voice-note retention, approvers, monthly budget). Voice notes are not stored at all in this build.

Tests: `test/ai.analytics.test.ts` (pure logic) and `test/ai.e2e.test.ts` (end to end against a stub provider).
