from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from pydantic import BaseModel, Field, computed_field, model_validator

from app.investigation.diagnostics import finding
from app.schemas.common import ORM


class IncidentIn(BaseModel):
    title: str = Field(min_length=3, max_length=200)
    description: str = Field(min_length=3, max_length=4000)
    # Where customers see the symptom. The reporter does not know which service is broken, so this defaults to the
    # store's front door (every checkout enters there); finding the real origin is TraceIQ's job.
    affected_service: str = Field(default="api-gateway", pattern="^(api-gateway|order-service|payment-service|postgresql)$")
    severity: str = Field(pattern="^sev[1-4]$")
    window_start: datetime | None = None
    window_end: datetime | None = None
    relative_minutes: int | None = Field(default=None, ge=1, le=24 * 60)
    observations: str = Field(default="", max_length=4000)

    @model_validator(mode="after")
    def _window(self):
        if self.relative_minutes is None and (self.window_start is None or self.window_end is None):
            raise ValueError("provide window_start and window_end, or relative_minutes")
        if self.window_start and self.window_end:
            if self.window_start.tzinfo is None:
                self.window_start = self.window_start.replace(tzinfo=timezone.utc)
            if self.window_end.tzinfo is None:
                self.window_end = self.window_end.replace(tzinfo=timezone.utc)
            if self.window_start >= self.window_end:
                raise ValueError("window_start must be before window_end")
        return self


class IncidentOut(ORM):
    id: str
    number: int
    title: str
    description: str
    affected_service: str
    severity: str
    window_start: datetime
    window_end: datetime
    observations: str
    status: str
    created_by: str
    created_at: datetime
    updated_at: datetime
    resolved_at: datetime | None


class RunOut(ORM):
    id: str
    incident_id: str
    version: int
    mode: str
    status: str
    stage: str
    stage_log: list[dict[str, Any]]
    rounds: int
    model: str | None
    api_calls: int
    input_tokens: int
    output_tokens: int
    estimated_cost_usd: float | None
    summary: str | None
    overall_uncertainty: str | None
    missing_information: list[str]
    source_status: dict[str, Any]
    error: str | None
    created_at: datetime
    started_at: datetime | None
    finished_at: datetime | None
    duration_seconds: float | None


class EvidenceOut(ORM):
    id: str
    run_id: str
    code: str
    type: str
    source: str
    service: str | None
    timestamp: datetime | None
    trace_id: str | None
    request_id: str | None
    summary: str
    content: dict[str, Any]
    der_score: float
    der_factors: dict[str, Any]
    round: int
    sha256: str
    created_at: datetime


class LinkOut(ORM):
    cited_code: str
    evidence_id: str | None
    relation: str
    valid: bool
    check_notes: str


class HypothesisOut(ORM):
    id: str
    rank: int
    component: str
    category: str
    description: str
    reasoning: str
    uncertainty: str
    missing_information: list[str]
    suggested_check: str | None
    model_confidence: str | None
    validation_status: str
    validation_details: dict[str, Any]
    links: list[LinkOut]


class DiagnosticOut(ORM):
    id: str
    tool: str
    target: str
    requested_by: str
    status: str
    result: dict[str, Any]
    duration_ms: float
    evidence_code: str | None
    created_at: datetime

    @computed_field
    @property
    def finding(self) -> str:
        return finding(self.status, self.result)
