"""Structured output contract for Gemini. Enforced via response_schema and re-validated with Pydantic."""
from __future__ import annotations

from enum import Enum

from pydantic import BaseModel, Field


class Component(str, Enum):
    api_gateway = "api-gateway"
    order_service = "order-service"
    payment_service = "payment-service"
    postgresql = "postgresql"
    unknown = "unknown"


class Category(str, Enum):
    unavailable = "unavailable"
    connection_configuration = "connection_configuration"
    authentication_failure = "authentication_failure"
    application_error = "application_error"
    latency = "latency"
    resource_exhaustion = "resource_exhaustion"
    no_fault = "no_fault"
    other = "other"


class DiagnosticTool(str, Enum):
    none = "none"
    check_service_health = "check_service_health"
    check_dependency_connectivity = "check_dependency_connectivity"
    check_database_availability = "check_database_availability"
    recent_error_logs = "recent_error_logs"
    query_service_metrics = "query_service_metrics"
    compare_error_latency_patterns = "compare_error_latency_patterns"


class Confidence(str, Enum):
    low = "low"
    medium = "medium"
    high = "high"


class HypothesisOut(BaseModel):
    rank: int = Field(ge=1, le=5)
    suspected_component: Component
    cause_category: Category
    probable_cause: str = Field(max_length=600)
    reasoning_summary: str = Field(max_length=1500)
    supporting_evidence_ids: list[str] = Field(max_length=15)
    contradictory_evidence_ids: list[str] = Field(max_length=15)
    missing_information: list[str] = Field(max_length=8)
    suggested_check: DiagnosticTool
    suggested_check_target: Component
    uncertainty: str = Field(max_length=600)
    model_confidence: Confidence


class InvestigationOut(BaseModel):
    hypotheses: list[HypothesisOut] = Field(max_length=5)
    investigation_summary: str = Field(max_length=2000)
    overall_uncertainty: str = Field(max_length=1000)
    needs_more_evidence: bool
    insufficient_evidence: bool
