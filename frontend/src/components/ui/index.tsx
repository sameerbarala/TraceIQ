// shadcn/ui-style primitives (hand-written with the same class-variance-authority + tailwind-merge pattern).
import { cva, type VariantProps } from "class-variance-authority";
import { Loader2, AlertTriangle, Inbox, X } from "lucide-react";
import { forwardRef, useEffect, type ButtonHTMLAttributes, type HTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none cursor-pointer",
  { variants: {
      variant: { default: "bg-primary text-primary-fg hover:bg-primary/90", secondary: "bg-surface-2 text-fg border border-border hover:bg-border/60",
        ghost: "hover:bg-surface-2 text-fg", danger: "bg-bad/90 text-white hover:bg-bad", success: "bg-ok/90 text-white hover:bg-ok",
        outline: "border border-border text-fg hover:bg-surface-2" },
      size: { sm: "h-8 px-3", md: "h-9 px-4", lg: "h-11 px-6 text-base", icon: "h-9 w-9" } },
    defaultVariants: { variant: "default", size: "md" } });

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> { loading?: boolean }
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, loading, children, disabled, ...p }, ref) => (
  <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || loading} {...p}>
    {loading && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}{children}
  </button>));
Button.displayName = "Button";

export const Card = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => <div className={cn("rounded-xl border border-border bg-surface", className)} {...p} />;
export const CardHeader = ({ className, title, subtitle, action }: { className?: string; title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) => (
  <div className={cn("flex items-start justify-between gap-3 border-b border-border px-5 py-3.5", className)}>
    <div><h3 className="text-sm font-semibold text-fg">{title}</h3>{subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}</div>{action}
  </div>);
export const CardBody = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => <div className={cn("p-5", className)} {...p} />;

const tone: Record<string, string> = {
  ok: "bg-ok/15 text-ok border-ok/30", warn: "bg-warn/15 text-warn border-warn/30", bad: "bg-bad/15 text-bad border-bad/30",
  info: "bg-accent/15 text-accent border-accent/30", primary: "bg-primary/15 text-[#a99ffb] border-primary/30", muted: "bg-surface-2 text-muted border-border" };
export const Badge = ({ t = "muted", className, children }: { t?: keyof typeof tone; className?: string; children: ReactNode }) => (
  <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", tone[t], className)}>{children}</span>);

const statusTone: Record<string, keyof typeof tone> = {
  healthy: "ok", resolved: "ok", completed: "ok", supported: "ok", verified: "ok", approved: "ok", reachable: "ok", ok: "ok", paid: "ok",
  degraded: "warn", partially_supported: "warn", awaiting_review: "primary", recovery_approval_pending: "primary", inconclusive: "warn",
  unverified: "warn", queued: "info", running: "info", investigating: "info", verification_pending: "info", pending: "info",
  diagnosis_confirmed: "ok", diagnosis_corrected: "primary", recovery_approved: "ok",
  unavailable: "bad", failed: "bad", contradicted: "bad", blocked: "bad", recovery_blocked: "bad", diagnosis_rejected: "bad",
  recovery_unsuccessful: "bad", verification_failed: "bad", insufficient_evidence: "warn", cancelled: "muted", unknown: "muted", empty: "warn", stale: "warn",
  sev1: "bad", sev2: "warn", sev3: "info", sev4: "muted" };
export const StatusBadge = ({ s }: { s: string }) => <Badge t={statusTone[s] ?? "muted"}>{s.replace(/_/g, " ")}</Badge>;

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...p }, ref) => (
  <input ref={ref} className={cn("h-9 w-full rounded-md border border-border bg-bg px-3 text-sm text-fg placeholder:text-muted/70 focus:border-accent outline-none", className)} {...p} />));
Input.displayName = "Input";
export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...p }, ref) => (
  <textarea ref={ref} className={cn("min-h-20 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-fg placeholder:text-muted/70 focus:border-accent outline-none", className)} {...p} />));
Textarea.displayName = "Textarea";
export const Select = ({ className, ...p }: SelectHTMLAttributes<HTMLSelectElement>) => (
  <select className={cn("h-9 rounded-md border border-border bg-bg px-2 text-sm text-fg focus:border-accent outline-none", className)} {...p} />);
export const Label = ({ children, htmlFor, className }: { children: ReactNode; htmlFor?: string; className?: string }) => (
  <label htmlFor={htmlFor} className={cn("text-xs font-medium text-muted", className)}>{children}</label>);
export const Field = ({ label, children, hint, error }: { label: string; children: ReactNode; hint?: string; error?: string }) => (
  <label className="grid gap-1.5"><span className="text-xs font-medium text-muted">{label}</span>{children}
    {error ? <span className="text-xs text-bad">{error}</span> : hint && <span className="text-xs text-muted/80">{hint}</span>}</label>);

export const Skeleton = ({ className }: { className?: string }) => <div className={cn("animate-pulse rounded-md bg-surface-2", className)} />;
export const Spinner = ({ label = "Loading…" }: { label?: string }) => (
  <div className="flex items-center gap-2 p-6 text-sm text-muted" role="status"><Loader2 className="h-4 w-4 animate-spin" />{label}</div>);
export const ErrorState = ({ error, onRetry }: { error: unknown; onRetry?: () => void }) => (
  <div className="flex items-start gap-3 rounded-lg border border-bad/30 bg-bad/10 p-4 text-sm" role="alert">
    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-bad" />
    <div className="flex-1"><p className="font-medium text-fg">Something went wrong</p><p className="text-muted">{(error as Error)?.message ?? String(error)}</p></div>
    {onRetry && <Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button>}
  </div>);
export const Empty = ({ title, children, icon }: { title: string; children?: ReactNode; icon?: ReactNode }) => (
  <div className="flex flex-col items-center justify-center gap-2 p-10 text-center">
    <div className="text-muted">{icon ?? <Inbox className="h-8 w-8" />}</div><p className="text-sm font-medium">{title}</p>
    {children && <div className="max-w-md text-sm text-muted">{children}</div>}</div>);

export function Sheet({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    if (open) window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : "details"}>
      <div className="absolute inset-0 bg-black/60" onClick={onClose} />
      <div className={cn("relative flex h-full w-full flex-col border-l border-border bg-surface shadow-2xl", wide ? "max-w-3xl" : "max-w-xl")}>
        <div className="flex items-center justify-between border-b border-border px-5 py-3"><h2 className="font-semibold">{title}</h2>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close"><X className="h-4 w-4" /></Button></div>
        <div className="flex-1 overflow-y-auto p-5">{children}</div>
      </div>
    </div>);
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: ReactNode }[] }) {
  return (
    <div className="flex gap-1 border-b border-border" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={cn("-mb-px border-b-2 px-3 py-2 text-sm cursor-pointer", value === t.id ? "border-primary text-fg" : "border-transparent text-muted hover:text-fg")}>{t.label}</button>))}
    </div>);
}

export const Stat = ({ label, value, sub, icon, tone: t }: { label: string; value: ReactNode; sub?: ReactNode; icon?: ReactNode; tone?: "ok" | "warn" | "bad" }) => (
  <Card className="p-4">
    <div className="flex items-center justify-between text-xs text-muted">{label}{icon}</div>
    <div className={cn("mt-2 text-2xl font-semibold tabular-nums", t === "ok" && "text-ok", t === "warn" && "text-warn", t === "bad" && "text-bad")}>{value}</div>
    {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
  </Card>);

export const Pager = ({ page, pageSize, total, onPage }: { page: number; pageSize: number; total: number; onPage: (p: number) => void }) => {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="flex items-center justify-between px-1 py-3 text-xs text-muted">
      <span>{total} total · page {page} of {pages}</span>
      <div className="flex gap-2"><Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</Button>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onPage(page + 1)}>Next</Button></div>
    </div>);
};
