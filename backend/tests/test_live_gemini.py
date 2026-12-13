"""Opt-in test against the REAL Gemini API (uses quota). Skipped by default and when no key is set. Run from backend/:
    uv run --env-file ../.env pytest -m live
"""
import os

import pytest

KEY, MODEL = os.environ.get("LIVE_GEMINI_API_KEY", ""), os.environ.get("GEMINI_MODEL", "")


@pytest.mark.live
@pytest.mark.skipif(not KEY, reason="GEMINI_API_KEY not set")
async def test_live_structured_output(monkeypatch):
    from app.core.config import get_settings
    from app.gemini.client import GeminiClient
    from app.gemini.prompts import SYSTEM_TRACEIQ
    from app.gemini.schemas import InvestigationOut

    s = get_settings()
    monkeypatch.setattr(s, "gemini_api_key", KEY)
    if MODEL:
        monkeypatch.setattr(s, "gemini_model", MODEL)
    prompt = ('<evidence>\n{"id":"E001","service":"payment-service","summary":"connection refused by postgresql"}\n'
              '{"id":"E002","service":"postgresql","summary":"pg_up dropped from 1 to 0"}\n</evidence>')
    res = await GeminiClient().generate(SYSTEM_TRACEIQ, prompt, InvestigationOut)
    assert res.input_tokens > 0 and res.output_tokens > 0
    assert res.parsed.hypotheses
    cited = {c for h in res.parsed.hypotheses for c in h.supporting_evidence_ids}
    assert cited and cited <= {"E001", "E002"}
