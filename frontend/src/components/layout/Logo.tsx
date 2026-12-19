import { SCHOOL } from "@/lib/school";
import { cn } from "@/lib/utils";

/** Aasiom crest — shield with open book, torch flame and laurel. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn("h-9 w-9", className)} aria-hidden>
      <defs>
        <linearGradient id="aasiom-shield" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e03131" /><stop offset="1" stopColor="#a61e1e" /></linearGradient>
      </defs>
      <rect width="64" height="64" rx="16" fill="#ffffff" />
      <path d="M32 5l22 7v17c0 15-9.5 24.5-22 30C19.5 53.5 10 44 10 29V12z" fill="#13294b" />
      <path d="M32 9.5l18 5.7V29c0 12.6-7.8 20.6-18 25.4C21.8 49.6 14 41.6 14 29V15.2z" fill="url(#aasiom-shield)" />
      {/* flame */}
      <path d="M32 13.5c3.2 3.4 4.3 6 2.6 8.6-.8 1.2-1.6 1.7-2.6 1.9-1-.2-1.8-.7-2.6-1.9-1.7-2.6-.6-5.2 2.6-8.6z" fill="#ffd43b" />
      <rect x="30.6" y="23.5" width="2.8" height="5" rx="1" fill="#ffd43b" />
      {/* open book */}
      <path d="M18.5 31.5c4.8-1.6 9.4-1.2 13.5 1.4v13c-4.1-2.6-8.7-3-13.5-1.4z" fill="#fff" />
      <path d="M45.5 31.5c-4.8-1.6-9.4-1.2-13.5 1.4v13c4.1-2.6 8.7-3 13.5-1.4z" fill="#f1f3f5" />
      <path d="M32 32.9v13" stroke="#13294b" strokeWidth="1.2" />
      {/* stars */}
      <circle cx="21" cy="21" r="1.6" fill="#fff" /><circle cx="43" cy="21" r="1.6" fill="#fff" />
    </svg>
  );
}

export function Logo({ collapsed, className }: { collapsed?: boolean; className?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark />
      {!collapsed && (
        <div className="leading-tight">
          <p className="font-display text-[13px] font-semibold leading-[1.2]">{SCHOOL.name}</p>
          <p className="mt-0.5 text-[11px] font-medium text-subtle">{SCHOOL.product}</p>
        </div>
      )}
    </div>
  );
}
