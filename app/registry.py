from __future__ import annotations

import hashlib
import logging
from dataclasses import replace

from .adapters import AdapterRegistry
from .config import GatewayConfig
from .errors import NoEligibleCandidate
from .requests import CanonicalRequest
from .types import Candidate

logger = logging.getLogger("hopexai.registry")


def _key_fingerprint(key: str | None) -> str:
    if not key:
        return "none"
    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:16]


class Registry:
    """Single fixed upstream.

    There is exactly one provider (0vai), one base URL, and one manual
    model (void-v1-flash) in the active configuration. No discovery, no
    weighted selection, no affinity: every request goes to that model
    with the first configured key that has not already failed during
    this request.
    """

    def __init__(self, adapters: AdapterRegistry | None = None):
        self.adapters = adapters or AdapterRegistry()

    async def candidates(self, config: GatewayConfig, request: CanonicalRequest) -> list[Candidate]:
        for provider in config.providers:
            if not provider.enabled:
                continue
            for base in provider.base_urls:
                if not base.enabled:
                    continue
                manual = next((m for m in base.manual_models if m.enabled), None)
                if manual is None:
                    continue
                if "vision" in request.required_capabilities:
                    raise NoEligibleCandidate(
                        "capability_unavailable",
                        "No currently available model is verified to support this request (vision).",
                        503,
                    )
                capabilities = dict(base.default_capabilities.as_dict())
                capabilities.update({k: v for k, v in manual.capabilities.as_dict().items() if v is not None})
                missing = [c for c in request.required_capabilities if c != "vision" and capabilities.get(c) is not True]
                if missing:
                    raise NoEligibleCandidate(
                        "capability_unavailable",
                        f"No currently available model is verified to support this request ({', '.join(sorted(missing))}).",
                        503,
                    )
                context_window = manual.context_window
                if context_window is not None and context_window > 0:
                    required_tokens = request.estimated_input_tokens() + (request.max_output_tokens or 1024)
                    if required_tokens > context_window:
                        raise NoEligibleCandidate(
                            "context_length_exceeded",
                            "The conversation is too large for the available model context window. Reduce the input or use a shorter conversation.",
                            400,
                        )
                endpoints = {key: [value] for key, value in base.endpoint_overrides.as_paths().items()}
                endpoints.setdefault("chat_completions", ["chat/completions"])
                auth = base.auth or provider.auth
                if auth.mode == "none":
                    key_values: list[str | None] = [None]
                else:
                    key_values = [item.get_secret_value() for item in base.api_keys]
                if not key_values:
                    continue
                candidate = Candidate(
                    provider=provider,
                    base=base,
                    model_id=manual.id,
                    api_format="openai_chat",
                    endpoints=endpoints,
                    capabilities=capabilities,
                    pricing=manual.pricing or "unknown",
                    context_window=context_window,
                    provider_priority=provider.priority,
                    provider_weight=1.0,
                    model_weight=manual.selection_weight,
                )
                candidate.key_options = [(value, _key_fingerprint(value)) for value in key_values]
                return [candidate]
        raise NoEligibleCandidate(
            "upstream_unavailable",
            "No compatible HopeXAI upstream is currently available.",
            503,
        )

    def choose(
        self,
        candidates: list[Candidate],
        request: CanonicalRequest,
        *,
        affinity: dict[str, str] | None = None,
        failed_models: set[tuple[str, str, str]] | None = None,
        failed_bases: set[tuple[str, str]] | None = None,
        failed_providers: set[str] = None,
        tried_keys: set[tuple[str, str, str]] | None = None,
        excluded_endpoints: dict[tuple[str, str, str], set[str]] | None = None,
    ) -> Candidate | None:
        if not candidates:
            return None
        candidate = candidates[0]
        failed_models = failed_models or set()
        failed_bases = failed_bases or set()
        failed_providers = failed_providers or set()
        tried_keys = tried_keys or set()
        excluded_endpoints = excluded_endpoints or {}
        if candidate.provider_name in failed_providers:
            return None
        if (candidate.provider_name, candidate.base_url) in failed_bases:
            return None
        if (candidate.provider_name, candidate.base_url, candidate.model_id) in failed_models:
            return None
        kind = self.adapters.for_candidate(candidate).endpoint_kind(candidate, request.kind)
        excluded = excluded_endpoints.get((candidate.provider_name, candidate.base_url, kind), set())
        paths = [path for path in candidate.endpoints.get(kind, []) if path not in excluded]
        if not paths:
            return None
        keys = [item for item in candidate.key_options if (candidate.provider_name, candidate.base_url, item[1]) not in tried_keys]
        if not keys:
            return None
        clone = replace(candidate)
        clone.key_options = keys
        clone.endpoint_path = paths[0]
        clone.api_key, clone.key_fingerprint = keys[0]
        return clone

    def endpoint_kind(self, candidate: Candidate, public_kind: str) -> str:
        return self.adapters.for_candidate(candidate).endpoint_kind(candidate, public_kind)
