"""Thin wrapper around the official google-genai SDK with bounded retries, timeouts and usage accounting.
No hardcoded responses: if the API fails, a GeminiError is raised and the investigation reports it."""
from __future__ import annotations

import asyncio
import json
import logging
import random
import time
from dataclasses import dataclass
from typing import Protocol

from pydantic import BaseModel, ValidationError

from app.core.config import get_settings

log = logging.getLogger("traceiq.gemini")


class GeminiError(Exception):
    def __init__(self, kind: str, message: str, retryable: bool = False) -> None:
        super().__init__(message)
        self.kind, self.retryable = kind, retryable


@dataclass
class GeminiResult:
    parsed: BaseModel
    raw_text: str
    model: str
    input_tokens: int
    output_tokens: int
    attempts: int
    latency_ms: float


class LLMClient(Protocol):
    model: str

    async def generate(self, system: str, prompt: str, schema: type[BaseModel]) -> GeminiResult: ...


def _classify(exc: Exception) -> GeminiError:
    from google.genai import errors
    if isinstance(exc, GeminiError):
        return exc
    if isinstance(exc, asyncio.TimeoutError):
        return GeminiError("timeout", "Gemini request timed out", retryable=True)
    if isinstance(exc, errors.APIError):
        code = getattr(exc, "code", None)
        msg = (getattr(exc, "message", None) or str(exc))[:300]
        if code in (401, 403) or "API key not valid" in msg or "API_KEY_INVALID" in msg:
            return GeminiError("auth", f"Gemini rejected the API key ({code})")
        if code == 429:
            return GeminiError("rate_limited", f"Gemini rate limit or quota exceeded: {msg}", retryable=True)
        if code == 404:
            return GeminiError("model_not_found", f"Model not available to this key: {msg}")
        if code and code >= 500:
            return GeminiError("server_error", f"Gemini server error {code}", retryable=True)
        return GeminiError("api_error", f"Gemini API error {code}: {msg}")
    name = type(exc).__name__
    if "Connect" in name or "Network" in name or "Timeout" in name:
        return GeminiError("network", f"Network error contacting Gemini: {name}", retryable=True)
    return GeminiError("unexpected", f"{name}: {str(exc)[:200]}")


class GeminiClient:
    def __init__(self) -> None:
        s = get_settings()
        if not s.gemini_api_key:
            raise GeminiError("missing_key", "GEMINI_API_KEY is not configured on the server")
        from google import genai
        self._client = genai.Client(api_key=s.gemini_api_key)
        self.model = s.gemini_model
        self.timeout = s.gemini_timeout_seconds
        self.max_retries = s.gemini_max_retries

    async def generate(self, system: str, prompt: str, schema: type[BaseModel]) -> GeminiResult:
        from google.genai import types
        cfg = types.GenerateContentConfig(system_instruction=system, response_mime_type="application/json",
                                          response_schema=schema, temperature=0.2, max_output_tokens=8192)
        attempts, last = 0, None
        in_tok = out_tok = 0
        t0 = time.perf_counter()
        while attempts <= self.max_retries:
            attempts += 1
            try:
                resp = await asyncio.wait_for(
                    self._client.aio.models.generate_content(model=self.model, contents=prompt, config=cfg), self.timeout)
                um = resp.usage_metadata
                in_tok += (um.prompt_token_count or 0) if um else 0
                out_tok += ((um.candidates_token_count or 0) + (getattr(um, "thoughts_token_count", 0) or 0)) if um else 0
                text = resp.text or ""
                if not text.strip():
                    raise GeminiError("empty_response", "Gemini returned an empty response", retryable=True)
                try:
                    parsed = schema.model_validate(json.loads(text))
                except json.JSONDecodeError as e:
                    raise GeminiError("malformed_json", f"Gemini output was not valid JSON: {e}", retryable=True) from e
                except ValidationError as e:
                    raise GeminiError("schema_validation", f"Gemini output failed schema validation: {e.errors()[:3]}",
                                      retryable=True) from e
                return GeminiResult(parsed, text, self.model, in_tok, out_tok, attempts,
                                    round((time.perf_counter() - t0) * 1000, 1))
            except Exception as exc:  # noqa: BLE001
                last = _classify(exc)
                log.warning("gemini attempt %s failed: %s %s", attempts, last.kind, last)
                if not last.retryable or attempts > self.max_retries:
                    break
                await asyncio.sleep(min(20, 2 ** attempts + random.random()))
        assert last is not None
        last.usage = (in_tok, out_tok, attempts)  # type: ignore[attr-defined]
        raise last


def get_llm() -> LLMClient:
    return GeminiClient()


def estimate_cost(in_tok: int, out_tok: int) -> float | None:
    s = get_settings()
    if s.gemini_price_input_per_mtok is None or s.gemini_price_output_per_mtok is None:
        return None
    return round(in_tok / 1e6 * s.gemini_price_input_per_mtok + out_tok / 1e6 * s.gemini_price_output_per_mtok, 6)
