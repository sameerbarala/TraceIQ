import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { Logo } from "@/components/Layout";
import { Button, Card, Field, Input } from "@/components/ui";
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
    <div className="flex min-h-full items-center justify-center p-4">
      <div className="w-full max-w-sm"><Link to="/" className="mb-6 flex justify-center"><Logo className="text-xl" /></Link>
        <Card className="p-6"><h1 className="mb-5 text-lg font-semibold">{title}</h1>{children}</Card></div>
    </div>);
}

export function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const loc = useLocation() as { state?: { from?: string; expired?: boolean; demo?: boolean } };
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(""); setBusy(true);
    try { await login(email, password); nav(loc.state?.from ?? "/app", { replace: true }); }
    catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <Shell title="Sign in to TraceIQ">
      {loc.state?.expired && <p className="mb-4 rounded-md border border-warn/30 bg-warn/10 p-2 text-xs text-warn">Your session expired. Please sign in again.</p>}
      {loc.state?.demo && <p className="mb-4 rounded-md border border-accent/30 bg-accent/10 p-2 text-xs text-accent">Use the judge demo credentials provided by the team.</p>}
      <form onSubmit={submit} className="grid gap-4">
        <Field label="Email"><Input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" required /></Field>
        <Field label="Password"><PasswordInput id="password" value={password} onChange={setPassword} autoComplete="current-password" /></Field>
        {err && <p className="text-sm text-bad" role="alert">{err}</p>}
        <Button type="submit" loading={busy}>Sign in</Button>
      </form>
      <p className="mt-4 text-center text-xs text-muted">No account? <Link to="/register" className="text-accent">Create one</Link> (viewer access).<br />Forgot your password? Ask an administrator to reset it.</p>
    </Shell>);
}

export function Register() {
  const { register } = useAuth();
  const nav = useNavigate();
  const [f, setF] = useState({ email: "", name: "", password: "", confirm: "" });
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const problems = passwordProblems(f.password);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr("");
    if (problems.length) return setErr(`Password needs ${problems.join(", ")}.`);
    if (f.password !== f.confirm) return setErr("Passwords do not match.");
    setBusy(true);
    try { await register(f.email, f.name, f.password); nav("/app"); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <Shell title="Create an account">
      <form onSubmit={submit} className="grid gap-4">
        <Field label="Display name"><Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required maxLength={80} /></Field>
        <Field label="Email"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="username" required /></Field>
        <Field label="Password" hint={f.password && problems.length ? `Needs ${problems.join(", ")}` : "At least 10 characters with a letter and a number"}>
          <PasswordInput id="new-password" value={f.password} onChange={(v) => setF({ ...f, password: v })} autoComplete="new-password" /></Field>
        <Field label="Confirm password"><PasswordInput id="confirm-password" value={f.confirm} onChange={(v) => setF({ ...f, confirm: v })} autoComplete="new-password" /></Field>
        {err && <p className="text-sm text-bad" role="alert">{err}</p>}
        <Button type="submit" loading={busy}>Create account</Button>
      </form>
      <p className="mt-4 text-center text-xs text-muted">New accounts get Viewer access; an administrator can grant Engineer access. <Link to="/login" className="text-accent">Sign in</Link></p>
    </Shell>);
}
