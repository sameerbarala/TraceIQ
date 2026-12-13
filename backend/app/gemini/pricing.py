"""What an investigation would cost at Google's published paid-tier price.

The team uses the free tier, so nothing is actually billed; the figure lets a reader compare approaches.
Source: https://ai.google.dev/gemini-api/docs/pricing (Standard tier, USD per 1M tokens, read 2026-12-10)."""
from __future__ import annotations

from datetime import date, datetime, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.models import EvaluationResult, EvaluationRun, InvestigationRun

# model -> [(valid from, input price, output price including thinking tokens)], oldest first
PRICES: dict[str, list[tuple[date, float, float]]] = {
    "gemini-3.5-flash-lite": [(date.min, 0.30, 2.50)],
    "gemini-3.6-flash": [(date.min, 0.75, 3.75), (date(2027, 1, 1), 1.50, 7.50)],
}


def price_for(model: str | None, on: datetime | None = None) -> tuple[float, float] | None:
    """(input, output) price, or None when unknown. GEMINI_PRICE_* overrides the table for the configured model."""
    s = get_settings()
    if model == s.gemini_model and s.gemini_price_input_per_mtok is not None and s.gemini_price_output_per_mtok is not None:
        return s.gemini_price_input_per_mtok, s.gemini_price_output_per_mtok
    day = (on or datetime.now(timezone.utc)).date()
    valid = [(i, o) for start, i, o in PRICES.get(model or "", []) if start <= day]
    return valid[-1] if valid else None


def estimate_cost(in_tok: int, out_tok: int, model: str | None, on: datetime | None = None) -> float | None:
    p = price_for(model, on)
    return round(in_tok / 1e6 * p[0] + out_tok / 1e6 * p[1], 6) if p else None


def backfill_costs(db: Session) -> int:
    """Fill the cost of runs recorded before prices were known, from their recorded model and token counts."""
    from app.evaluation.runner import summarize
    n = 0
    for r in db.scalars(select(InvestigationRun).where(InvestigationRun.estimated_cost_usd.is_(None), InvestigationRun.input_tokens > 0)):
        r.estimated_cost_usd = estimate_cost(r.input_tokens, r.output_tokens, r.model, r.created_at)
        n += r.estimated_cost_usd is not None
    for ev in db.scalars(select(EvaluationRun)):
        rows = db.scalars(select(EvaluationResult).where(EvaluationResult.evaluation_run_id == ev.id)).all()
        missing = [r for r in rows if r.estimated_cost_usd is None and r.status != "skipped"]
        for r in missing:
            r.estimated_cost_usd = estimate_cost(r.input_tokens, r.output_tokens, ev.model, r.created_at)
        if missing and ev.summary:
            totals = summarize(rows)
            ev.summary = {k: {**v, "total_estimated_cost_usd": totals[k].get("total_estimated_cost_usd")} if k in ("traceiq", "baseline") else v
                          for k, v in ev.summary.items()}
    db.commit()
    return n
