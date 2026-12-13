import { useState, type FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { Logo } from "@/components/Layout";
import { StoreScene } from "@/components/StoreScene";
import { Button, Field, Input, Spinner } from "@/components/ui";
import { useAuth } from "@/features/auth/AuthContext";

export const passwordProblems = (p: string) => [
  p.length < 10 && "at least 10 characters", !/[A-Za-z]/.test(p) && "a letter", !/[0-9]/.test(p) && "a number"].filter(Boolean) as string[];

function PasswordInput({ value, onChange, id, autoComplete }: { value: string; onChange: (v: string) => void; id: string; autoComplete: string }) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <Input id={id} type={show ? "text" : "password"} value={value} onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} required className="pr-10" />
      <button type="button" onClick={() => setShow(!show)} className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer p-1 text-muted hover:text-fg" aria-label={show ? "Hide password" : "Show password"}>
        {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}</button>
    </div>);
}

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="grid min-h-full grid-rows-[auto_1fr] lg:grid-cols-2 lg:grid-rows-1">
      <div className="flex flex-col overflow-clip bg-primary px-6 py-5 text-white lg:px-14 lg:py-10">
        <Link to="/" className="relative z-10 w-fit"><Logo onColor className="text-[22px]" /></Link>
        <p className="relative z-10 mt-10 hidden max-w-xl text-[44px] font-extrabold leading-[1.05] tracking-[-0.04em] lg:block xl:text-[52px]">Find the origin, with evidence you can verify.</p>
        <StoreScene broken="postgres" className="mx-auto my-auto hidden w-[calc(100%+7rem)] max-w-none shrink-0 lg:-mx-14 lg:block" />
      </div>
      <div className="flex items-start justify-center px-6 py-10 lg:items-center">
        <div className="w-full max-w-[400px]"><h1 className="mb-7 text-[32px] font-extrabold leading-tight tracking-[-0.035em]">{title}</h1>{children}</div>
      </div>
    </div>);
}

export function Login() {
  const { login, me, loading } = useAuth();
  const loc = useLocation() as { state?: { from?: string; expired?: boolean; demo?: boolean } };
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { await login(email.trim(), password); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  if (loading) return <Spinner label="Checking session…" />;
  if (me) return <Navigate to={loc.state?.from ?? "/app"} replace />;
  return (
    <Shell title="Sign in to TraceIQ">
      {loc.state?.expired && <p className="mb-4 rounded-md bg-warn-soft p-3 text-sm text-warn">Your session expired. Please sign in again.</p>}
      {loc.state?.demo && <p className="mb-4 rounded-md bg-powder p-3 text-sm">Use the judge demo credentials provided by the team.</p>}
      <form onSubmit={submit} className="grid gap-4">
        <Field label="Email"><Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></Field>
        <Field label="Password"><PasswordInput id="password" value={password} onChange={setPassword} autoComplete="current-password" /></Field>
        {err && <p className="text-sm text-bad" role="alert">{err}</p>}
        <Button type="submit" size="lg" loading={busy}>Sign in</Button>
      </form>
      <p className="mt-6 text-sm leading-relaxed text-muted">No account? <Link to="/register" className="text-accent">Create one</Link> (viewer access).<br />Forgot your password? Ask an administrator to reset it.</p>
    </Shell>);
}

export function Register() {
  const { register, me, loading } = useAuth();
  const [f, setF] = useState({ email: "", name: "", password: "", confirm: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const problems = passwordProblems(f.password);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr("");
    if (!f.name.trim()) return setErr("Enter your name.");
    if (problems.length) return setErr(`Password needs ${problems.join(", ")}.`);
    if (f.password !== f.confirm) return setErr("Passwords do not match.");
    setBusy(true);
    try { await register(f.email.trim(), f.name.trim(), f.password); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  if (loading) return <Spinner label="Checking session…" />;
  if (me) return <Navigate to="/app" replace />;
  return (
    <Shell title="Create an account">
      <form onSubmit={submit} className="grid gap-4">
        <Field label="Display name"><Input autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={80} /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="username" required /></Field>
        <Field label="Password" hint={f.password && problems.length ? `Needs ${problems.join(", ")}` : "At least 10 characters with a letter and a number"}>
          <PasswordInput id="new-password" value={f.password} onChange={(v) => setF({ ...f, password: v })} autoComplete="new-password" /></Field>
        <Field label="Confirm password" error={f.confirm && f.confirm !== f.password ? "Does not match yet" : undefined}><PasswordInput id="confirm-password" value={f.confirm} onChange={(v) => setF({ ...f, confirm: v })} autoComplete="new-password" /></Field>
        {err && <p className="text-sm text-bad" role="alert">{err}</p>}
        <Button type="submit" size="lg" loading={busy}>Create account</Button>
      </form>
      <p className="mt-6 text-sm leading-relaxed text-muted">Already have an account? <Link to="/login" className="text-accent">Sign in</Link><br />New accounts can view everything. An administrator can give you Engineer access to investigate.</p>
    </Shell>);
}
