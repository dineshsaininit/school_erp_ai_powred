import {
  BarChart3, BookOpen, School, Bus, CalendarDays, CalendarRange, CheckCircle2, ClipboardCheck, FileText, GraduationCap,
  LayoutDashboard, Library, Megaphone, NotebookPen, ReceiptText, Settings, ShieldCheck, Sparkles, Sprout, UserPlus, Users, Wallet, Banknote, type LucideIcon,
} from "lucide-react";
import type { Role } from "./types";

export interface NavItem { href: string; label: string; icon: LucideIcon; roles: Role[]; badgeKey?: "approvals" | "admissions" }
export interface NavGroup { label: string; items: NavItem[] }

const ALL: Role[] = ["SCHOOL_ADMIN", "PRINCIPAL", "TEACHER", "ACCOUNTANT", "STAFF", "PARENT", "STUDENT"];
const MGMT: Role[] = ["SCHOOL_ADMIN", "PRINCIPAL"];

export const NAV: NavGroup[] = [
  { label: "Overview", items: [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ALL },
    { href: "/approvals", label: "Approvals", icon: CheckCircle2, roles: MGMT, badgeKey: "approvals" },
    { href: "/calendar", label: "Calendar", icon: CalendarDays, roles: ALL },
    { href: "/school", label: "About school", icon: School, roles: ALL },
  ]},
  { label: "People", items: [
    { href: "/admissions", label: "Admissions", icon: UserPlus, roles: [...MGMT, "STAFF"], badgeKey: "admissions" },
    { href: "/students", label: "Students", icon: GraduationCap, roles: [...MGMT, "TEACHER", "STAFF", "ACCOUNTANT"] },
    { href: "/staff", label: "Teachers & Staff", icon: Users, roles: MGMT },
  ]},
  { label: "Academics", items: [
    { href: "/attendance", label: "Attendance", icon: ClipboardCheck, roles: [...MGMT, "TEACHER", "PARENT", "STUDENT"] },
    { href: "/academics", label: "Classes & Subjects", icon: BookOpen, roles: MGMT },
    { href: "/timetable", label: "Timetable", icon: CalendarRange, roles: ALL.filter((r) => r !== "ACCOUNTANT") },
    { href: "/homework", label: "Homework", icon: NotebookPen, roles: [...MGMT, "TEACHER", "PARENT", "STUDENT"] },
    { href: "/hpc", label: "Progress Cards", icon: Sprout, roles: [...MGMT, "TEACHER", "PARENT", "STUDENT"] },
    { href: "/examinations", label: "Examinations", icon: FileText, roles: [...MGMT, "TEACHER", "PARENT", "STUDENT"] },
  ]},
  { label: "Finance & Operations", items: [
    { href: "/fees", label: "Fees", icon: Wallet, roles: [...MGMT, "ACCOUNTANT", "PARENT"] },
    { href: "/expenses", label: "Expenses", icon: ReceiptText, roles: [...MGMT, "ACCOUNTANT"] },
    { href: "/salaries", label: "Salaries", icon: Banknote, roles: [...MGMT, "ACCOUNTANT"] },
    { href: "/documents", label: "Documents", icon: FileText, roles: [...MGMT, "STAFF"] },
    { href: "/requests", label: "Document requests", icon: FileText, roles: [...MGMT, "STAFF", "PARENT", "STUDENT"] },
    { href: "/library", label: "Library", icon: Library, roles: [...MGMT, "STAFF", "STUDENT"] },
    { href: "/transport", label: "Transport", icon: Bus, roles: [...MGMT, "STAFF", "PARENT"] },
  ]},
  { label: "Insights & Admin", items: [
    { href: "/communication", label: "Notices", icon: Megaphone, roles: ALL },
    { href: "/ai", label: "AI Assistant", icon: Sparkles, roles: ALL },
    { href: "/reports", label: "Reports & Analytics", icon: BarChart3, roles: [...MGMT, "ACCOUNTANT"] },
    { href: "/settings", label: "Settings", icon: Settings, roles: ["SCHOOL_ADMIN"] },
    { href: "/audit", label: "Audit Log", icon: ShieldCheck, roles: MGMT },
  ]},
];

export const navFor = (role: Role) =>
  NAV.map((g) => ({ ...g, items: g.items.filter((i) => i.roles.includes(role)) })).filter((g) => g.items.length);

export const canAccess = (role: Role, path: string) => {
  const item = NAV.flatMap((g) => g.items).find((i) => path === i.href || path.startsWith(i.href + "/"));
  return !item || item.roles.includes(role) || (path.startsWith("/students/") && (role === "PARENT" || role === "STUDENT"));
};
