"""TraceIQ SQLite schema (SQLAlchemy 2.0). All timestamps are timezone-aware UTC."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import JSON, Boolean, CheckConstraint, DateTime, Float, ForeignKey, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.types import TypeDecorator
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_id() -> str:
    return uuid.uuid4().hex


class UTCDateTime(TypeDecorator):
    """SQLite drops tzinfo; store UTC and normalise back to aware UTC on read."""
    impl = DateTime(timezone=True)
    cache_ok = True

    def process_bind_param(self, value, dialect):
        if value is not None and value.tzinfo is not None:
            value = value.astimezone(timezone.utc)
        return value

    def process_result_value(self, value, dialect):
        if value is not None and value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value


ROLES = ("admin", "engineer", "viewer")


class User(Base):
    __tablename__ = "users"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    email: Mapped[str] = mapped_column(String(254), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(80))
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[str] = mapped_column(String(16), default="viewer")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    last_login_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    __table_args__ = (CheckConstraint("role in ('admin','engineer','viewer')", name="ck_user_role"),)


class UserSession(Base):
    __tablename__ = "sessions"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    csrf_token: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    expires_at: Mapped[datetime] = mapped_column(UTCDateTime())
    revoked_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    user: Mapped[User] = relationship()


class LoginAttempt(Base):
    __tablename__ = "login_attempts"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    key: Mapped[str] = mapped_column(String(300), index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)


class Service(Base):
    __tablename__ = "services"
    id: Mapped[str] = mapped_column(String(40), primary_key=True)  # e.g. "payment-service"
    display_name: Mapped[str] = mapped_column(String(80))
    kind: Mapped[str] = mapped_column(String(20))  # gateway|service|database
    health_url: Mapped[str | None] = mapped_column(String(200), nullable=True)
    prometheus_job: Mapped[str | None] = mapped_column(String(60), nullable=True)
    description: Mapped[str] = mapped_column(Text, default="")


class ServiceDependency(Base):
    __tablename__ = "service_dependencies"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    source_id: Mapped[str] = mapped_column(ForeignKey("services.id"))
    target_id: Mapped[str] = mapped_column(ForeignKey("services.id"))
    protocol: Mapped[str] = mapped_column(String(20), default="http")
    __table_args__ = (UniqueConstraint("source_id", "target_id"),)


INCIDENT_STATUSES = (
    "created", "queued", "investigating", "awaiting_review", "inconclusive", "failed", "cancelled",
    "diagnosis_confirmed", "diagnosis_corrected", "diagnosis_rejected", "recovery_approval_pending",
    "recovery_approved", "recovery_blocked", "verification_pending", "resolved", "recovery_unsuccessful",
)


BENCHMARK_MARK = "[benchmark "  # start of Incident.observations for cases the evaluation runner opened


class Incident(Base):
    __tablename__ = "incidents"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    number: Mapped[int] = mapped_column(Integer, unique=True)
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str] = mapped_column(Text)
    affected_service: Mapped[str] = mapped_column(ForeignKey("services.id"))
    severity: Mapped[str] = mapped_column(String(10))
    window_start: Mapped[datetime] = mapped_column(UTCDateTime())
    window_end: Mapped[datetime] = mapped_column(UTCDateTime())
    observations: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[str] = mapped_column(String(32), default="created", index=True)
    created_by: Mapped[str] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, onupdate=utcnow)
    resolved_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    runs: Mapped[list[InvestigationRun]] = relationship(back_populates="incident", order_by="InvestigationRun.created_at")
    __table_args__ = (CheckConstraint("severity in ('sev1','sev2','sev3','sev4')", name="ck_incident_sev"),)


class InvestigationRun(Base):
    __tablename__ = "investigation_runs"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    incident_id: Mapped[str] = mapped_column(ForeignKey("incidents.id", ondelete="CASCADE"), index=True)
    version: Mapped[int] = mapped_column(Integer, default=1)
    mode: Mapped[str] = mapped_column(String(16), default="traceiq")  # traceiq|baseline
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)
    # queued|running|completed|inconclusive|failed|cancelled
    stage: Mapped[str] = mapped_column(String(40), default="incident_accepted")
    stage_log: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    rounds: Mapped[int] = mapped_column(Integer, default=0)
    cancel_requested: Mapped[bool] = mapped_column(Boolean, default=False)
    reinvestigation_context: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    model: Mapped[str | None] = mapped_column(String(80), nullable=True)
    api_calls: Mapped[int] = mapped_column(Integer, default=0)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    estimated_cost_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    summary: Mapped[str | None] = mapped_column(Text, nullable=True)
    overall_uncertainty: Mapped[str | None] = mapped_column(Text, nullable=True)
    missing_information: Mapped[list[str]] = mapped_column(JSON, default=list)
    source_status: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    snapshot_id: Mapped[str | None] = mapped_column(String(32), nullable=True)  # evaluation reuse
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    incident: Mapped[Incident] = relationship(back_populates="runs")
    evidence: Mapped[list[Evidence]] = relationship(back_populates="run", order_by="Evidence.code")
    hypotheses: Mapped[list[Hypothesis]] = relationship(back_populates="run", order_by="Hypothesis.rank")
    diagnostics: Mapped[list[DiagnosticCheck]] = relationship(back_populates="run", order_by="DiagnosticCheck.created_at")

    @property
    def duration_seconds(self) -> float | None:
        if self.started_at and self.finished_at:
            return round((self.finished_at - self.started_at).total_seconds(), 2)
        return None


class Evidence(Base):
    __tablename__ = "evidence"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    run_id: Mapped[str] = mapped_column(ForeignKey("investigation_runs.id", ondelete="CASCADE"), index=True)
    code: Mapped[str] = mapped_column(String(8))  # E001
    type: Mapped[str] = mapped_column(String(16))  # log|metric|trace|diagnostic|health
    source: Mapped[str] = mapped_column(String(40))  # log_file|prometheus|jaeger|diagnostic|health_check
    service: Mapped[str | None] = mapped_column(String(40), nullable=True)
    timestamp: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    trace_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    request_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    summary: Mapped[str] = mapped_column(Text)
    content: Mapped[dict[str, Any]] = mapped_column(JSON)  # redacted original
    der_score: Mapped[float] = mapped_column(Float, default=0.0)
    der_factors: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    round: Mapped[int] = mapped_column(Integer, default=1)
    sha256: Mapped[str] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    run: Mapped[InvestigationRun] = relationship(back_populates="evidence")
    __table_args__ = (UniqueConstraint("run_id", "code"),)


class Hypothesis(Base):
    __tablename__ = "hypotheses"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    run_id: Mapped[str] = mapped_column(ForeignKey("investigation_runs.id", ondelete="CASCADE"), index=True)
    rank: Mapped[int] = mapped_column(Integer)
    component: Mapped[str] = mapped_column(String(40))
    category: Mapped[str] = mapped_column(String(40))
    description: Mapped[str] = mapped_column(Text)
    reasoning: Mapped[str] = mapped_column(Text)
    uncertainty: Mapped[str] = mapped_column(Text)
    missing_information: Mapped[list[str]] = mapped_column(JSON, default=list)
    suggested_check: Mapped[str | None] = mapped_column(String(60), nullable=True)
    model_confidence: Mapped[str | None] = mapped_column(String(10), nullable=True)  # low|medium|high (uncalibrated)
    validation_status: Mapped[str] = mapped_column(String(24), default="unverified")
    validation_details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    run: Mapped[InvestigationRun] = relationship(back_populates="hypotheses")
    links: Mapped[list[HypothesisEvidence]] = relationship(back_populates="hypothesis", cascade="all, delete-orphan")


class HypothesisEvidence(Base):
    __tablename__ = "hypothesis_evidence"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    hypothesis_id: Mapped[str] = mapped_column(ForeignKey("hypotheses.id", ondelete="CASCADE"), index=True)
    evidence_id: Mapped[str | None] = mapped_column(ForeignKey("evidence.id", ondelete="CASCADE"), nullable=True)
    cited_code: Mapped[str] = mapped_column(String(16))  # what the model cited, even if invalid
    relation: Mapped[str] = mapped_column(String(16))  # supporting|contradicting
    valid: Mapped[bool] = mapped_column(Boolean, default=False)
    check_notes: Mapped[str] = mapped_column(Text, default="")
    hypothesis: Mapped[Hypothesis] = relationship(back_populates="links")
    evidence: Mapped[Evidence | None] = relationship()


class DiagnosticCheck(Base):
    __tablename__ = "diagnostic_checks"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    run_id: Mapped[str] = mapped_column(ForeignKey("investigation_runs.id", ondelete="CASCADE"), index=True)
    tool: Mapped[str] = mapped_column(String(60))
    target: Mapped[str] = mapped_column(String(60))
    requested_by: Mapped[str] = mapped_column(String(20))  # engine|model|verification
    status: Mapped[str] = mapped_column(String(16))  # ok|failed|error|rejected
    result: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    duration_ms: Mapped[float] = mapped_column(Float, default=0)
    evidence_code: Mapped[str | None] = mapped_column(String(8), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    run: Mapped[InvestigationRun] = relationship(back_populates="diagnostics")


class Review(Base):
    __tablename__ = "reviews"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    incident_id: Mapped[str] = mapped_column(ForeignKey("incidents.id", ondelete="CASCADE"), index=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("investigation_runs.id", ondelete="CASCADE"))
    hypothesis_id: Mapped[str | None] = mapped_column(ForeignKey("hypotheses.id"), nullable=True)
    decision: Mapped[str] = mapped_column(String(16))  # confirm|correct|reject|stop
    corrected_component: Mapped[str | None] = mapped_column(String(40), nullable=True)
    corrected_category: Mapped[str | None] = mapped_column(String(40), nullable=True)
    comment: Mapped[str] = mapped_column(Text, default="")
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class RecoveryAction(Base):
    __tablename__ = "recovery_actions"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    incident_id: Mapped[str] = mapped_column(ForeignKey("incidents.id", ondelete="CASCADE"), index=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("investigation_runs.id"))
    review_id: Mapped[str] = mapped_column(ForeignKey("reviews.id"))
    version: Mapped[int] = mapped_column(Integer, default=1)
    recommendation_hash: Mapped[str] = mapped_column(String(64))
    component: Mapped[str] = mapped_column(String(40))
    category: Mapped[str] = mapped_column(String(40))
    action: Mapped[str] = mapped_column(Text)
    reason: Mapped[str] = mapped_column(Text)
    expected_outcome: Mapped[str] = mapped_column(Text)
    risks: Mapped[str] = mapped_column(Text)
    operator_instructions: Mapped[str] = mapped_column(Text)
    supporting_evidence: Mapped[list[str]] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(24), default="pending")
    # pending|approved|blocked|superseded|verification_pending|verified|verification_failed
    decided_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    decided_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    approved_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    decision_comment: Mapped[str] = mapped_column(Text, default="")
    verification: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    verified_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    verified_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class IncidentReport(Base):
    __tablename__ = "incident_reports"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    incident_id: Mapped[str] = mapped_column(ForeignKey("incidents.id", ondelete="CASCADE"), unique=True)
    title: Mapped[str] = mapped_column(String(200))
    outcome: Mapped[str] = mapped_column(String(32))
    content: Mapped[dict[str, Any]] = mapped_column(JSON)
    generated_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class EvaluationRun(Base):
    __tablename__ = "evaluation_runs"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    status: Mapped[str] = mapped_column(String(16), default="queued")  # queued|running|completed|failed|cancelled
    model: Mapped[str] = mapped_column(String(80))
    scenario_ids: Mapped[list[str]] = mapped_column(JSON, default=list)
    order_seed: Mapped[int] = mapped_column(Integer, default=0)
    progress: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    summary: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    notes: Mapped[str] = mapped_column(Text, default="")
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime(), nullable=True)


class EvaluationResult(Base):
    __tablename__ = "evaluation_results"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    evaluation_run_id: Mapped[str] = mapped_column(ForeignKey("evaluation_runs.id", ondelete="CASCADE"), index=True)
    scenario_id: Mapped[str] = mapped_column(String(8))
    approach: Mapped[str] = mapped_column(String(16))  # traceiq|baseline
    investigation_run_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(String(16))  # completed|inconclusive|failed
    top1_correct: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    top3_correct: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    predicted: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    evidence_refs_total: Mapped[int] = mapped_column(Integer, default=0)
    evidence_refs_valid: Mapped[int] = mapped_column(Integer, default=0)
    evidence_relevant: Mapped[int] = mapped_column(Integer, default=0)
    diagnostic_checks: Mapped[int] = mapped_column(Integer, default=0)
    api_calls: Mapped[int] = mapped_column(Integer, default=0)
    input_tokens: Mapped[int] = mapped_column(Integer, default=0)
    output_tokens: Mapped[int] = mapped_column(Integer, default=0)
    estimated_cost_usd: Mapped[float | None] = mapped_column(Float, nullable=True)
    error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class TelemetrySnapshot(Base):
    """Frozen initial evidence pool so evaluation approaches see identical inputs."""
    __tablename__ = "telemetry_snapshots"
    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=new_id)
    incident_id: Mapped[str | None] = mapped_column(ForeignKey("incidents.id", ondelete="SET NULL"), nullable=True)
    content: Mapped[dict[str, Any]] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow)


class AuditLog(Base):
    __tablename__ = "audit_logs"
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    action: Mapped[str] = mapped_column(String(60), index=True)
    target_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    target_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime(), default=utcnow, index=True)


Index("ix_incident_sev_status", Incident.severity, Incident.status)
