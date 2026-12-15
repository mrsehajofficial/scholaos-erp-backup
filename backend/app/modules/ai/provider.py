from __future__ import annotations

import json
import os
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any

import httpx


@dataclass
class AIResponse:
    text: str
    provider: str
    prompt_tokens: int
    completion_tokens: int


class AIProvider(ABC):
    """Provider-independent AI service abstraction."""

    @abstractmethod
    async def generate(
        self, *, system_prompt: str, user_prompt: str, context: dict[str, Any]
    ) -> AIResponse: ...


class MockAIProvider(AIProvider):
    """Deterministic grounded responder for local/CI tests when no external key is active."""

    async def generate(
        self, *, system_prompt: str, user_prompt: str, context: dict[str, Any]
    ) -> AIResponse:
        summary_parts = [f"Grounded ERP Summary for {context.get('role', 'user')}:"]
        if "student_analytics" in context:
            st = context["student_analytics"]
            summary_parts.append(
                f"Student {st.get('student_name')} has overall {st.get('overall_percentage')}% "
                f"(trend: {st.get('trend')}, attendance: {st.get('attendance_percentage')}%)."
            )
        if "class_analytics" in context:
            cl = context["class_analytics"]
            summary_parts.append(
                f"Class average is {cl.get('class_average')}%, median {cl.get('median')}%, "
                f"students needing support: {cl.get('students_needing_support_count')}."
            )
        if "finance_summary" in context:
            fn = context["finance_summary"]
            summary_parts.append(
                f"Collected {fn.get('total_collected')} of {fn.get('total_billed')}; "
                f"outstanding {fn.get('total_outstanding')}."
            )
        if len(summary_parts) == 1:
            summary_parts.append("No additional authorized metrics were attached to this query.")
        text = " ".join(summary_parts)
        return AIResponse(
            text=text,
            provider="mock",
            prompt_tokens=max(1, len(user_prompt) // 4),
            completion_tokens=max(1, len(text) // 4),
        )


class GeminiAIProvider(AIProvider):
    """Google Gemini API provider using server-side GEMINI_API_KEY only."""

    def __init__(self, api_key: str, model: str = "gemini-2.0-flash") -> None:
        self._api_key = api_key
        self._model = model

    async def generate(
        self, *, system_prompt: str, user_prompt: str, context: dict[str, Any]
    ) -> AIResponse:
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{self._model}:generateContent?key={self._api_key}"
        )
        payload = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {
                            "text": (
                                "Authorized ERP Context (JSON):\n"
                                f"{json.dumps(context, default=str)}\n\n"
                                f"User Question: {user_prompt}"
                            )
                        }
                    ],
                }
            ],
            "generationConfig": {"temperature": 0.2, "maxOutputTokens": 512},
        }
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(url, json=payload)
            resp.raise_for_status()
            data = resp.json()
        text = data["candidates"][0]["content"]["parts"][0]["text"]
        usage = data.get("usageMetadata", {})
        return AIResponse(
            text=text,
            provider="gemini",
            prompt_tokens=int(usage.get("promptTokenCount", 0)),
            completion_tokens=int(usage.get("candidatesTokenCount", 0)),
        )


def get_ai_provider() -> AIProvider:
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if api_key and os.environ.get("ENVIRONMENT", "development") != "test":
        return GeminiAIProvider(api_key=api_key)
    return MockAIProvider()
