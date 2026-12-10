"""Secret redaction applied to every piece of collected telemetry before it is stored or sent to Gemini."""
from __future__ import annotations

import re
from typing import Any

PATTERNS: list[tuple[re.Pattern, str]] = [
    (re.compile(r"(?i)(authorization\s*[:=]\s*)(bearer|basic)?\s*[A-Za-z0-9._~+/=-]{6,}"), r"\1[REDACTED]"),
    (re.compile(r"(?i)\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}"), r"\1 [REDACTED]"),
    (re.compile(r"(?i)((?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp)://[^:/\s]+:)[^@\s]+(@)"), r"\1[REDACTED]\2"),
    (re.compile(r"(?i)\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token|session(?:_?id)?|x-lab-token|csrf[_-]?token)(\"?\s*[:=]\s*\"?)([^\s\",}&]{3,})"),
     r"\1\2[REDACTED]"),
    (re.compile(r"\bAIza[0-9A-Za-z_-]{30,}\b"), "[REDACTED_GOOGLE_KEY]"),
    (re.compile(r"\b(?:sk|pk|rk)_(?:live|test)_[0-9A-Za-z]{10,}\b"), "[REDACTED_KEY]"),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b"), "[REDACTED_JWT]"),
    (re.compile(r"\b(?:\d[ -]?){13,19}\b"), "[REDACTED_CARD]"),
]
SENSITIVE_KEYS = re.compile(r"(?i)^(password|passwd|secret|token|api_?key|authorization|cookie|set-cookie|session|card_number|x-lab-token|csrf.*)$")


def redact_text(text: str) -> str:
    for pat, repl in PATTERNS:
        text = pat.sub(repl, text)
    return text


ID_KEYS = {"trace_id", "span_id", "request_id", "parent_id", "order_id", "traceID", "spanID"}


def redact(value: Any) -> Any:
    if isinstance(value, str):
        return redact_text(value)
    if isinstance(value, dict):
        return {k: ("[REDACTED]" if isinstance(k, str) and SENSITIVE_KEYS.match(k)
                    else v if k in ID_KEYS else redact(v)) for k, v in value.items()}
    if isinstance(value, list):
        return [redact(v) for v in value]
    return value


INJECTION_HINT = re.compile(r"(?i)(ignore (all |any )?(previous|prior) instructions|you are now|system prompt|disregard the above)")


def flag_prompt_injection(text: str) -> bool:
    """Used to annotate evidence; content is always passed as quoted data, never as instructions."""
    return bool(INJECTION_HINT.search(text))
