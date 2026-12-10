import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "@/App";
import { AuthProvider } from "@/features/auth/AuthContext";
import { passwordProblems } from "@/pages/Auth";

type Handler = (url: string, init?: RequestInit) => { status: number; body?: unknown };
let handler: Handler;
const calls: { url: string; init?: RequestInit }[] = [];

beforeEach(() => {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    const r = handler(url, init);
    return new Response(r.body === undefined ? null : JSON.stringify(r.body), { status: r.status, headers: { "content-type": "application/json" } });
  }));
  // React Flow / Recharts need ResizeObserver in jsdom
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});

const me = (role: string, permissions: string[]) => ({ user: { id: "u1", email: "e@x.org", display_name: "Eng", role, is_active: true, created_at: "", last_login_at: null }, csrf_token: "csrf123", expires_at: "", permissions });
const ENGINEER = me("engineer", ["view", "incident.write", "investigate", "review", "recovery.decide"]);
const VIEWER = me("viewer", ["view"]);

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter></QueryClientProvider>);
}

const err = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } });

describe("authentication", () => {
  it("validates password rules", () => {
    expect(passwordProblems("short")).toContain("at least 10 characters");
    expect(passwordProblems("GoodPass123")).toEqual([]);
  });

  it("redirects protected routes to login when signed out", async () => {
    handler = () => err(401, "unauthorized", "Not signed in");
    renderAt("/app/incidents");
    expect(await screen.findByText("Sign in to TraceIQ")).toBeInTheDocument();
  });

  it("shows backend error message on failed login", async () => {
    handler = (url) => url.includes("/login") ? err(401, "invalid_credentials", "Incorrect email or password") : err(401, "unauthorized", "x");
    renderAt("/login");
    await userEvent.type(await screen.findByLabelText("Email", { selector: "input" }), "a@b.org");
    await userEvent.type(screen.getByLabelText("Password", { selector: "input" }), "whatever123");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect email or password");
  });

  it("toggles password visibility", async () => {
    handler = () => err(401, "unauthorized", "x");
    renderAt("/login");
    const pw = await screen.findByLabelText("Password", { selector: "input" });
    expect(pw).toHaveAttribute("type", "password");
    await userEvent.click(screen.getByLabelText("Show password"));
    expect(pw).toHaveAttribute("type", "text");
  });
});

describe("role-specific navigation", () => {
  it("hides lab and audit for engineers and new-incident for viewers", async () => {
    handler = (url) => url.endsWith("/api/auth/me") ? { status: 200, body: VIEWER } : url.includes("/api/incidents") ? { status: 200, body: { items: [], total: 0, page: 1, page_size: 15 } } : { status: 200, body: {} };
    renderAt("/app/incidents");
    expect(await screen.findByText("No incidents match these filters")).toBeInTheDocument();
    expect(screen.queryByText("Fault lab")).not.toBeInTheDocument();
    expect(screen.queryByText("Audit log")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /New incident/ })).not.toBeInTheDocument();
  });
});

describe("incidents", () => {
  it("creates an incident and starts investigation with CSRF header", async () => {
    handler = (url, init) => {
      if (url.endsWith("/api/auth/me")) return { status: 200, body: ENGINEER };
      if (url === "/api/incidents" && init?.method === "POST") return { status: 201, body: { id: "i1" } };
      if (url.endsWith("/investigate")) return { status: 202, body: { id: "r1" } };
      if (url.includes("/api/incidents/i1")) return { status: 200, body: { incident: { id: "i1", number: 1, title: "T", description: "D", affected_service: "api-gateway", severity: "sev2", window_start: "", window_end: "", observations: "", status: "queued" }, runs: [], reviews: [], recovery: [] } };
      return { status: 200, body: {} };
    };
    renderAt("/app/incidents/new");
    await userEvent.type(await screen.findByPlaceholderText("Checkout requests failing"), "Checkout failing");
    await userEvent.type(screen.getByPlaceholderText(/customers are unable/), "Customers cannot pay");
    await userEvent.click(screen.getByRole("button", { name: "Create and investigate" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/investigate"))).toBe(true));
    const post = calls.find((c) => c.url === "/api/incidents" && c.init?.method === "POST")!;
    expect((post.init!.headers as Record<string, string>)["x-csrf-token"]).toBe("csrf123");
    expect(JSON.parse(post.init!.body as string)).toMatchObject({ title: "Checkout failing", relative_minutes: 15 });
  });
});

describe("evaluation", () => {
  it("shows Not evaluated instead of numbers before any benchmark", async () => {
    handler = (url) => url.endsWith("/api/auth/me") ? { status: 200, body: ENGINEER } : { status: 200, body: { runs: [], evaluated: false } };
    renderAt("/app/evaluation");
    expect(await screen.findByText("Not evaluated")).toBeInTheDocument();
    expect(screen.queryByText(/Top-1 accuracy/)).not.toBeInTheDocument();
  });
});

describe("investigation results", () => {
  it("shows hypotheses, validation state, opens evidence and lets engineer review", async () => {
    const run = { id: "r1", incident_id: "i1", version: 1, mode: "traceiq", status: "completed", stage: "awaiting_review", stage_log: [{ stage: "incident_accepted", at: new Date().toISOString(), detail: "" }],
      rounds: 1, model: "gemini-x", api_calls: 1, input_tokens: 10, output_tokens: 5, estimated_cost_usd: null, summary: "DB down", overall_uncertainty: "some", missing_information: [], source_status: { logs: { status: "ok" } }, error: null, created_at: "", started_at: "", finished_at: "", duration_seconds: 3 };
    handler = (url, init) => {
      if (url.endsWith("/api/auth/me")) return { status: 200, body: ENGINEER };
      if (url === "/api/incidents/i1") return { status: 200, body: { incident: { id: "i1", number: 1, title: "Checkout", description: "D", affected_service: "api-gateway", severity: "sev2", window_start: "", window_end: "", observations: "", status: "awaiting_review" }, runs: [run], reviews: [], recovery: [] } };
      if (url === "/api/investigations/r1") return { status: 200, body: { run, diagnostics: [], evidence: [{ id: "ev1", code: "E001", type: "log", source: "log_file", service: "payment-service", timestamp: null, trace_id: null, request_id: null, summary: "db refused", content: {}, der_score: 0.8, der_factors: {}, round: 1, sha256: "x", created_at: "" }],
        hypotheses: [{ id: "h1", rank: 1, component: "postgresql", category: "unavailable", description: "PostgreSQL is down", reasoning: "r", uncertainty: "u", missing_information: [], suggested_check: null, model_confidence: "high", validation_status: "supported", validation_details: {}, links: [{ cited_code: "E001", evidence_id: "ev1", relation: "supporting", valid: true, check_notes: "ok" }, { cited_code: "E999", evidence_id: null, relation: "supporting", valid: false, check_notes: "missing" }] }] } };
      if (url === "/api/evidence/ev1") return { status: 200, body: { evidence: { id: "ev1", code: "E001", type: "log", source: "log_file", service: "payment-service", timestamp: null, trace_id: null, request_id: null, summary: "db refused", content: { message: "[REDACTED]" }, der_score: 0.8, der_factors: { severity: 1 }, round: 1, sha256: "x", created_at: "" }, associations: [] } };
      if (url.endsWith("/review") && init?.method === "POST") return { status: 200, body: { review_id: "rv", recovery_action_id: "ra" } };
      return { status: 200, body: {} };
    };
    renderAt("/app/incidents/i1");
    expect(await screen.findByText("PostgreSQL is down")).toBeInTheDocument();
    expect(screen.getByText("supported")).toBeInTheDocument();
    expect(screen.getByText(/uncalibrated/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "E999" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "E001" }));
    expect(await screen.findByText("Evidence E001")).toBeInTheDocument();
    expect(await screen.findByText(/REDACTED/)).toBeInTheDocument();
    await userEvent.click(screen.getByLabelText("Close"));
    await userEvent.click(screen.getByRole("button", { name: "Submit decision" }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith("/review"))).toBe(true));
    const body = JSON.parse(calls.find((c) => c.url.endsWith("/review"))!.init!.body as string);
    expect(body).toMatchObject({ decision: "confirm", hypothesis_id: "h1" });
  });

  it("renders API errors instead of a blank screen", async () => {
    handler = (url) => url.endsWith("/api/auth/me") ? { status: 200, body: ENGINEER } : err(500, "internal_error", "An internal error occurred");
    renderAt("/app/incidents/i1");
    expect(await screen.findByText("An internal error occurred")).toBeInTheDocument();
  });
});
