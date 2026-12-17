# Aasiom School OS (ERP)

Aasiom School OS — a general-purpose school ERP, built by AASIOM Technologies.

| Folder | What it is |
|---|---|
| [`frontend/`](frontend/README.md) | Next.js 15 web app for every role (admin, principal, teacher, accountant, office staff, parent, student) |
| [`backend/`](backend/README.md) | NestJS REST API (`/api/v1`) on PostgreSQL: auth, academics, students, staff, attendance, fees, exams, timetable, homework, notices, approvals, admissions, audit |

## Quick start (local, synthetic data)

```bash
# 1. API: http://localhost:4000 (embedded database, no install needed)
cd backend && npm install && npm run db:reset && npm run dev

# 2. Web app: http://localhost:3000
cd frontend && npm install
printf 'NEXT_PUBLIC_API_BASE_URL=http://localhost:4000\nNEXT_PUBLIC_USE_MOCK=false\n' > .env.local
npm run dev
```

Sign in as `admin@aasiom.in` with password `Aasiom@2026`. The other demo accounts are listed in [backend/README.md](backend/README.md#demo-accounts).

All bundled data is synthetic. Read the security notes in `backend/README.md` before using real data.

## Running a live school

**Backups.** From a computer that has the project, with the live database address in `DATABASE_URL`:

```bash
cd backend
npm run db:backup                         # writes .data/backups/school-os-<date-time>.backup.gz
npm run db:restore -- <file>              # only into a NEW, EMPTY database (it refuses otherwise)
```

The file contains every family's personal data. Keep it encrypted and offline, and delete old copies.
Practise a restore into a spare database now and then; the row counts are checked automatically.

**Parent logins.** Settings → Users → *Parent logins* creates one login per parent mobile number (siblings share
it) and shows printable slips with temporary passwords, once. Parents sign in with their mobile number and choose
their own password at first sign-in. Run it again after admitting new students: only new families are added.

**Two-step sign-in.** Each person can turn it on in *My profile* with Google or Microsoft Authenticator.
Recommended for admin, principal and accounts. If someone loses their phone, Settings → Users → *Reset 2-step*.

**Settings on the server** (environment variables):

| Variable | Meaning |
|---|---|
| `AI_DOCUMENT_READING=true` | allow sending admission documents (birth certificates, IDs) to the AI provider; off by default |
| `DEVICE_COOKIE_SECRET` | optional; signs the "known device" cookie (defaults to a value derived from `DATABASE_URL`) |
| `LOGIN_MAX_FAILURES` / `LOGIN_ACCOUNT_MAX_FAILURES` / `LOGIN_WINDOW_MINUTES` | wrong-password limits (5 per known device, 10 per account from unknown devices, 15 minutes) |
