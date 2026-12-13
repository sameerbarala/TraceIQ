// shadcn/ui-style primitives (hand-written with the same class-variance-authority + tailwind-merge pattern).
import { cva, type VariantProps } from "class-variance-authority";
import { AlertCircle, Ban, Check, CircleDashed, CircleHelp, Eye, Info, Loader2, OctagonAlert, Search, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { forwardRef, useEffect, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-bold transition-colors disabled:opacity-45 disabled:pointer-events-none cursor-pointer",
  { variants: {
      variant: { default: "bg-primary text-primary-fg hover:bg-primary-hover", secondary: "border border-border bg-surface text-fg hover:border-brand hover:bg-[#f6f3fb]",
        ghost: "text-fg hover:bg-lavender", danger: "border border-bad-fill bg-surface text-bad hover:bg-bad-soft", success: "bg-ok text-white hover:bg-[#2f5546]",
        outline: "border border-border text-fg hover:bg-surface-2" },
      size: { sm: "h-8 px-3 text-[13px]", md: "h-10 px-4", lg: "h-12 px-6 text-base", icon: "h-9 w-9" } },
    defaultVariants: { variant: "default", size: "md" } });

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> { loading?: boolean }
export const buttonClass = (o?: VariantProps<typeof buttonVariants>, extra?: string) => cn(buttonVariants(o), extra);
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, loading, children, disabled, ...p }, ref) => (
  <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} {...p}>
    {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{children}
  </button>));
Button.displayName = "Button";

export const Card = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => <div className={cn("min-w-0 overflow-hidden rounded-xl border border-border/80 bg-surface shadow-card", className)} {...p} />;
export const CardHeader = ({ className, title, subtitle, action }: { className?: string; title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) => (
  <div className={cn("flex items-start justify-between gap-3 px-5 pb-3 pt-4", className)}>
    <div className="min-w-0"><h3 className="text-base font-extrabold leading-snug tracking-tight text-fg">{title}</h3>{subtitle && <p className="mt-0.5 text-[13px] leading-snug text-muted">{subtitle}</p>}</div>{action}
  </div>);
export const CardBody = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => <div className={cn("px-5 pb-5 pt-2 first:pt-5", className)} {...p} />;

export type Tone = "ok" | "warn" | "bad" | "info" | "review" | "primary" | "muted";
const tone: Record<Tone, string> = {
  ok: "bg-ok-soft text-ok", warn: "bg-warn-soft text-warn", bad: "bg-bad-soft text-bad", info: "bg-info-soft text-info",
  review: "bg-review-soft text-review", primary: "bg-lavender text-[#554b92]", muted: "bg-surface-2 text-ink-2" };
export const Badge = ({ t = "muted", className, children }: { t?: Tone; className?: string; children: ReactNode }) => (
  <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-sm px-2 py-0.5 text-xs font-bold", tone[t], className)}>{children}</span>);

// Every state has a tone and an icon, so colour is never the only signal.
const statusTone: Record<string, Tone> = {
  healthy: "ok", resolved: "ok", completed: "ok", supported: "ok", verified: "ok", approved: "ok", reachable: "ok", ok: "ok", paid: "ok",
  diagnosis_confirmed: "ok", recovery_approved: "ok",
  degraded: "warn", declined: "warn", rejected: "warn", partially_supported: "warn", empty: "warn", stale: "warn", insufficient_evidence: "warn", recovery_unsuccessful: "warn", verification_failed: "warn",
  awaiting_review: "review", recovery_approval_pending: "review", inconclusive: "review", unverified: "review", diagnosis_corrected: "review", pending: "review",
  queued: "info", running: "info", investigating: "info", verification_pending: "info",
  unavailable: "bad", failed: "bad", contradicted: "bad",
  blocked: "muted", recovery_blocked: "muted", diagnosis_rejected: "muted", cancelled: "muted", unknown: "muted",
  sev1: "bad", sev2: "warn", sev3: "info", sev4: "muted" };
const toneIcon: Record<Tone, LucideIcon> = { ok: Check, warn: TriangleAlert, bad: OctagonAlert, info: Info, review: Eye, primary: Info, muted: CircleDashed };
const statusIcon: Record<string, LucideIcon> = { inconclusive: CircleHelp, unverified: CircleHelp, unknown: CircleHelp, blocked: Ban, recovery_blocked: Ban, diagnosis_rejected: X, cancelled: X,
  queued: CircleDashed, running: CircleDashed, investigating: Search, verification_pending: CircleDashed };
export const toneOf = (s: string): Tone => statusTone[s.replace(/^order /, "")] ?? "muted";
export const StatusBadge = ({ s }: { s: string }) => {
  const t = toneOf(s);
  const Icon = statusIcon[s] ?? toneIcon[t];
  return <Badge t={t}><Icon className="h-3 w-3 shrink-0" strokeWidth={2.6} aria-hidden />{s.replace(/_/g, " ")}</Badge>;
};

const field = "rounded-md border border-[#a79fba] bg-surface text-sm text-fg outline-none transition-shadow focus:border-primary focus:ring-3 focus:ring-brand/30 disabled:bg-surface-2 disabled:text-muted";
export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn(field, "h-10 w-full px-3 placeholder:text-muted", className)} {...p} />));
Input.displayName = "Input";
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn(field, "min-h-20 w-full px-3 py-2 placeholder:text-muted", className)} {...p} />));
Textarea.displayName = "Textarea";
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => <select className={cn(field, "h-10 cursor-pointer px-2.5", className)} {...p} />;
export const Label = ({ children, htmlFor, className }: { children: ReactNode; htmlFor?: string; className?: string }) => (
  <label htmlFor={htmlFor} className={cn("text-xs font-medium text-muted", className)}>{children}</label>);
export const Field = ({ label, children, hint, error }: { label: string; children: ReactNode; hint?: string; error?: string }) => (
  <label className="grid gap-1.5"><span className="text-[13px] font-bold text-fg">{label}</span>{children}
    {error ? <span className="text-xs font-medium text-bad">{error}</span> : hint && <span className="text-xs text-muted">{hint}</span>}</label>);

export const Skeleton = ({ className }: { className?: string }) => <div className={cn("animate-pulse rounded-xl bg-lavender/70", className)} />;

/** Loading is the product's own gesture: a line tracing from stop to stop. */
export const TraceLoader = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 84 20" className={cn("h-5 w-[84px] shrink-0", className)} fill="none" aria-hidden>
    <path d="M8 10H76" stroke="#d8d1e3" strokeWidth="3" strokeLinecap="round" /><path d="M8 10H76" pathLength={1} stroke="#8d83c8" strokeWidth="3" strokeLinecap="round" strokeDasharray="1" className="trace-load" />
    {[8, 30.7, 53.3, 76].map((x) => <circle key={x} cx={x} cy="10" r="5" fill="#fff" stroke="#8d83c8" strokeWidth="2.5" />)}</svg>);
export const Spinner = ({ label = "Loading…" }: { label?: string }) => (
  <div className="flex items-center gap-3 p-6 text-sm text-muted" role="status"><TraceLoader />{label}</div>);
export const ErrorState = ({ error, onRetry }: { error: unknown; onRetry?: () => void }) => (
  <div className="flex items-start gap-3 rounded-lg bg-warn-soft p-4 text-sm" role="alert">
    <AlertCircle className="mt-0.5 h-[18px] w-[18px] shrink-0 text-warn" aria-hidden />
    <div className="flex-1"><p className="font-bold text-fg">This did not work</p><p className="text-ink-2">{(error as Error)?.message ?? String(error)}</p></div>
    {onRetry && <Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button>}
  </div>);
export const Empty = ({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) => (
  <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
    <div className="mb-1 text-review">{icon ?? <svg viewBox="0 0 96 40" className="h-10 w-24" fill="none" aria-hidden><path d="M12 12H40Q48 12 48 20T56 28H84" stroke="#b6a4d8" strokeWidth="3" strokeDasharray="1 7" strokeLinecap="round" /><circle cx="12" cy="12" r="7" fill="#efeaf8" stroke="#b6a4d8" strokeWidth="3" /><circle cx="84" cy="28" r="7" fill="#fff" stroke="#b6a4d8" strokeWidth="3" /></svg>}</div>
    <p className="text-[15px] font-bold">{title}</p>
    {children && <div className="max-w-md text-sm leading-relaxed text-muted">{children}</div>}</div>);

export function Sheet({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    if (open) window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : "details"}>
      <div className="absolute inset-0 bg-[#4a4466]/35" onClick={onClose} />
      <div className={cn("relative flex h-full w-full flex-col bg-surface shadow-lift", wide ? "max-w-3xl" : "max-w-xl", "sm:rounded-l-2xl")}>
        <div className="flex items-center justify-between border-b border-border px-6 py-4"><h2 className="text-lg font-extrabold tracking-tight">{title}</h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></Button></div>
        <div className="flex-1 overflow-y-auto p-6">{children}</div>
      </div>
    </div>);
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: ReactNode }[] }) {
  return (
    <div className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={cn("cursor-pointer whitespace-nowrap border-b-3 px-3.5 pb-2.5 pt-2 text-sm font-bold", value === t.id ? "border-primary text-[#554b92]" : "border-transparent text-muted hover:text-fg")}>{t.label}</button>))}
    </div>);
}

export const Pager = ({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) => {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between px-1 py-3 text-xs text-muted">
      <span>{total} total · page {page} of {pages}</span>
      <div className="flex gap-2"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button></div>
    </div>);
};
