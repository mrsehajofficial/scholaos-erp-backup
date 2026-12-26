from __future__ import annotations

import json
import os
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any

import httpx

DEFAULT_OPENAI_BASE_URL = ""
DEFAULT_OPENAI_API_KEY = ""
DEFAULT_OPENAI_MODEL = "gemini-flash-lite"

_TRANSIENT_UPSTREAM_ERROR_PREFIXES = (
    "i seem to be encountering an error",
    "sorry, something went wrong",
    "something went wrong",
    "an error occurred",
)
_FALLBACK_MODELS = (
    "gemini-flash-lite",
    "gemini-3.5-flash",
    "gemini-3.7-flash",
    "gemini-auto",
)


@dataclass
class AIResponse:
    text: str
    provider: str
    prompt_tokens: int
    completion_tokens: int
    model: str = ""


class AIProvider(ABC):
    """Provider-independent AI service abstraction."""

    @abstractmethod
    async def chat(
        self,
        *,
        messages: list[dict[str, str]],
        temperature: float = 0.1,
        max_tokens: int = 1200,
    ) -> AIResponse: ...

    async def generate(
        self, *, system_prompt: str, user_prompt: str, context: dict[str, Any]
    ) -> AIResponse:
        msgs = [
            {"role": "system", "content": system_prompt},
            {
                "role": "user",
                "content": (
                    "Authorized ERP Context (JSON):\n"
                    f"{json.dumps(context, default=str)}\n\n"
                    f"User Question: {user_prompt}"
                ),
            },
        ]
        return await self.chat(messages=msgs)


class MockAIProvider(AIProvider):
    """Deterministic grounded responder used strictly in unit/CI test environment."""

    async def chat(
        self,
        *,
        messages: list[dict[str, str]],
        temperature: float = 0.1,
        max_tokens: int = 1200,
    ) -> AIResponse:
        last_user = next(
            (m["content"] for m in reversed(messages) if m.get("role") == "user"),
            "",
        )
        if "<tool_result>" in last_user:
            text = f"Grounded ERP Summary from verified database query: {last_user[:400]}"
        elif "Authorized ERP Context (JSON):" in last_user:
            try:
                raw_ctx = last_user.split("Authorized ERP Context (JSON):\n", 1)[1].split(
                    "\n\nUser Question:", 1
                )[0]
                ctx = json.loads(raw_ctx)
            except Exception:
                ctx = {}
            parts = [f"Grounded ERP Summary for {ctx.get('role', 'user')}:"]
            if "student_analytics" in ctx:
                st = ctx["student_analytics"]
                parts.append(
                    f"Student {st.get('student_name')} has overall {st.get('overall_percentage')}% "
                    f"(trend: {st.get('trend')}, attendance: {st.get('attendance_percentage')}%)."
                )
            if "class_analytics" in ctx:
                cl = ctx["class_analytics"]
                parts.append(
                    f"Class average is {cl.get('class_average')}%, median {cl.get('median')}%, "
                    f"students needing support: {cl.get('students_needing_support_count')}."
                )
            if "finance_summary" in ctx:
                fn = ctx["finance_summary"]
                parts.append(
                    f"Collected {fn.get('total_collected')} of {fn.get('total_billed')}; "
                    f"outstanding {fn.get('total_outstanding')}."
                )
            if len(parts) == 1:
                parts.append("No additional authorized metrics were attached to this query.")
            text = " ".join(parts)
        else:
            text = (
                '<tool_call>{"tool": "execute_readonly_sql", '
                '"sql": "SELECT COUNT(*) AS total_students '
                "FROM students WHERE status = 'active'\"}</tool_call>"
            )
        return AIResponse(
            text=text,
            provider="mock",
            model="mock",
            prompt_tokens=max(1, len(last_user) // 4),
            completion_tokens=max(1, len(text) // 4),
        )


def normalize_openai_chat_url(base_url: str) -> str:
    clean = base_url.strip().rstrip("/")
    if not clean.startswith("http://") and not clean.startswith("https://"):
        clean = f"https://{clean}"
    if clean.endswith("/chat/completions"):
        return clean
    if clean.endswith("/v1"):
        return f"{clean}/chat/completions"
    return f"{clean}/v1/chat/completions"


class OpenAICompatibleProvider(AIProvider):
    """OpenAI-compatible /v1/chat/completions provider."""

    def __init__(
        self,
        base_url: str = DEFAULT_OPENAI_BASE_URL,
        api_key: str = DEFAULT_OPENAI_API_KEY,
        model: str = DEFAULT_OPENAI_MODEL,
    ) -> None:
        self.base_url = base_url.strip() or DEFAULT_OPENAI_BASE_URL
        self.endpoint = normalize_openai_chat_url(self.base_url) if self.base_url else ""
        self.api_key = api_key.strip() or DEFAULT_OPENAI_API_KEY
        self.model = model.strip() or DEFAULT_OPENAI_MODEL

    async def chat(
        self,
        *,
        messages: list[dict[str, str]],
        temperature: float = 0.1,
        max_tokens: int = 1200,
    ) -> AIResponse:
        if not self.base_url or not self.endpoint:
            return AIResponse(
                text=(
                    "This feature requires an AI API to be connected. "
                    "Please configure the AI API Base URL and API Key in AI Settings."
                ),
                provider="unconfigured",
                model="none",
            )
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        candidates: list[str] = [self.model]
        if "morrowtest.wasmer.app" in self.endpoint:
            for fm in _FALLBACK_MODELS:
                if fm not in candidates:
                    candidates.append(fm)

        last_err: Exception | None = None
        last_resp: AIResponse | None = None

        async with httpx.AsyncClient(timeout=75.0, follow_redirects=True) as client:
            for candidate_model in candidates[:3]:
                payload = {
                    "model": candidate_model,
                    "messages": messages,
                    "temperature": temperature,
                    "max_tokens": max_tokens,
                }
                try:
                    resp = await client.post(self.endpoint, headers=headers, json=payload)
                    resp.raise_for_status()
                    data = resp.json()
                except Exception as exc:  # noqa: BLE001
                    last_err = exc
                    continue

                choice = (data.get("choices") or [{}])[0]
                msg = choice.get("message") or {}
                text = str(msg.get("content") or "").strip()
                usage = data.get("usage") or {}
                candidate_resp = AIResponse(
                    text=text,
                    provider="openai_compatible",
                    model=str(data.get("model") or candidate_model),
                    prompt_tokens=int(usage.get("prompt_tokens") or 0),
                    completion_tokens=int(usage.get("completion_tokens") or 0),
                )
                last_resp = candidate_resp
                low = text.lower()
                if text and not any(low.startswith(p) for p in _TRANSIENT_UPSTREAM_ERROR_PREFIXES):
                    return candidate_resp

        if last_resp is not None and last_resp.text:
            return last_resp
        if last_err is not None:
            raise last_err
        raise RuntimeError("AI provider returned an empty completion.")


def get_ai_provider(
    override_cfg: dict[str, Any] | None = None,
    *,
    force_live: bool = False,
) -> AIProvider:
    if not force_live and os.environ.get("ENVIRONMENT", "development") == "test":
        return MockAIProvider()

    cfg = override_cfg or {}
    base_url = (
        str(cfg.get("base_url") or "").strip()
        or os.environ.get("AI_BASE_URL", "").strip()
        or DEFAULT_OPENAI_BASE_URL
    )
    api_key = (
        str(cfg.get("api_key") or "").strip()
        or os.environ.get("AI_API_KEY", "").strip()
        or os.environ.get("OPENAI_API_KEY", "").strip()
        or DEFAULT_OPENAI_API_KEY
    )
    model = (
        str(cfg.get("model") or "").strip()
        or os.environ.get("AI_MODEL", "").strip()
        or DEFAULT_OPENAI_MODEL
    )
    return OpenAICompatibleProvider(base_url=base_url, api_key=api_key, model=model)
