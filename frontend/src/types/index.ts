// Mirrors backend Pydantic schemas (app/schemas/*.py). Keep in sync when changing the API.
export type Role = "admin" | "engineer" | "viewer";
export interface User { id: string; email: string; display_name: string; role: Role; is_active: boolean; created_at: string; last_login_at: string | null }
export interface Me { user: User; csrf_token: string; expires_at: string; permissions: string[] }
export interface Page<T> { items: T[]; total: number; page: number; page_size: number }

export type Severity = "sev1" | "sev2" | "sev3" | "sev4";
export interface Incident {
  id: string; number: number; title: string; description: string; affected_service: string; severity: Severity;
  window_start: string; window_end: string; observations: string; status: string; created_by: string;
  created_at: string; updated_at: string; resolved_at: string | null;
}
export interface StageEntry { stage: string; at: string; detail: string }
export interface SourceStatus { name?: string; status: string; detail?: unknown; items?: number; latest?: string | null }
export interface Run {
  id: string; incident_id: string; version: number; mode: string; status: string; stage: string; stage_log: StageEntry[];
  rounds: number; model: string | null; api_calls: number; input_tokens: number; output_tokens: number;
  estimated_cost_usd: number | null; summary: string | null; overall_uncertainty: string | null; missing_information: string[];
  source_status: Record<string, SourceStatus>; error: string | null; created_at: string; started_at: string | null;
  finished_at: string | null; duration_seconds: number | null;
}
export interface Evidence {
  id: string; run_id: string; code: string; type: string; source: string; service: string | null; timestamp: string | null;
  trace_id: string | null; request_id: string | null; summary: string; content: Record<string, unknown>; der_score: number;
  der_factors: Record<string, number | boolean>; round: number; sha256: string; created_at: string;
}
export interface Link { cited_code: string; evidence_id: string | null; relation: "supporting" | "contradicting"; valid: boolean; check_notes: string }
export interface Hypothesis {
  id: string; rank: number; component: string; category: string; description: string; reasoning: string; uncertainty: string;
  missing_information: string[]; suggested_check: string | null; model_confidence: string | null; validation_status: string;
  validation_details: { invalid_references?: string[]; ignored_contradictions?: string[]; note?: string }; links: Link[];
}
export interface Diagnostic { id: string; tool: string; target: string; requested_by: string; status: string; result: Record<string, unknown>; duration_ms: number; evidence_code: string | null; created_at: string }
export interface RunResults { run: Run; hypotheses: Hypothesis[]; diagnostics: Diagnostic[]; evidence: Evidence[] }
export interface Review { id: string; run_id: string; hypothesis_id: string | null; decision: string; corrected_component: string | null; corrected_category: string | null; comment: string; user_email: string; created_at: string }
export interface Recovery {
  id: string; incident_id: string; run_id: string; version: number; recommendation_hash: string; component: string; category: string;
  action: string; reason: string; expected_outcome: string; risks: string; operator_instructions: string; supporting_evidence: string[];
  status: string; decided_by: string | null; decided_at: string | null; decision_comment: string; verification: Record<string, unknown> | null;
  verified_at: string | null; created_at: string; lab_operation: string | null;
}
export interface IncidentDetail { incident: Incident; runs: Run[]; reviews: Review[]; recovery: Recovery[] }
export interface ServiceStatus {
  id: string; name: string; kind: string; status: string; health: Record<string, unknown>; scrape_up: number | null;
  request_rate: number | null; error_rate: number | null; p50_latency_s: number | null; p95_latency_s: number | null; metrics_error: string | null;
}
export const COMPONENTS = ["api-gateway", "order-service", "payment-service", "postgresql"] as const;
export const CATEGORIES = ["unavailable", "connection_configuration", "authentication_failure", "application_error", "latency", "resource_exhaustion", "other"] as const;

/** One Prometheus range query from /api/telemetry/metrics. */
export interface MetricSeries { series: { labels: Record<string, string>; points: [number, number][] }[]; error: string | null; query?: string; step?: number }
