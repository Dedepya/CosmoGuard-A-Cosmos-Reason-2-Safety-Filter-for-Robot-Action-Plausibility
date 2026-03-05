"""
agent.py
Core inference agent wrapping Cosmos Reason 2 for physical plausibility evaluation.
Supports both local model loading and NVIDIA API endpoint.
"""

from __future__ import annotations

import base64
import logging
import os
from dataclasses import dataclass
from enum import Enum
from pathlib import Path
from typing import Optional

import requests
import torch
from PIL import Image
from transformers import AutoModelForCausalLM, AutoProcessor

logger = logging.getLogger(__name__)


class InferenceMode(str, Enum):
    LOCAL = "local"
    NVIDIA_API = "nvidia_api"


@dataclass
class AgentConfig:
    model_id: str = "nvidia/cosmos-reason2"
    endpoint: InferenceMode = InferenceMode.LOCAL
    api_key: Optional[str] = None
    api_base_url: str = "https://integrate.api.nvidia.com/v1"
    max_tokens: int = 512
    temperature: float = 0.2
    device: str = "cuda"
    dtype: torch.dtype = torch.bfloat16


@dataclass
class AgentResponse:
    raw_text: str
    verdict: str           # "PASS" | "FAIL" | "UNCERTAIN"
    confidence: float      # 0.0 – 1.0
    rationale: str
    tokens_used: int = 0


class CosmosReasonAgent:
    """
    Wraps Cosmos Reason 2 for physical plausibility inference.

    Usage:
        config = AgentConfig(endpoint=InferenceMode.LOCAL)
        agent = CosmosReasonAgent(config)
        response = agent.infer(frames, prompt)
    """

    def __init__(self, config: AgentConfig):
        self.config = config
        self._model = None
        self._processor = None

        if config.endpoint == InferenceMode.LOCAL:
            self._load_local_model()
        elif config.endpoint == InferenceMode.NVIDIA_API:
            if not config.api_key:
                config.api_key = os.environ.get("NVIDIA_API_KEY")
            if not config.api_key:
                raise ValueError(
                    "NVIDIA_API_KEY must be set for API mode. "
                    "Export it or pass via AgentConfig.api_key."
                )

    # ------------------------------------------------------------------
    # Model Loading
    # ------------------------------------------------------------------

    def _load_local_model(self) -> None:
        logger.info("Loading Cosmos Reason 2 locally: %s", self.config.model_id)
        self._processor = AutoProcessor.from_pretrained(
            self.config.model_id, trust_remote_code=True
        )
        self._model = AutoModelForCausalLM.from_pretrained(
            self.config.model_id,
            torch_dtype=self.config.dtype,
            device_map=self.config.device,
            trust_remote_code=True,
        )
        self._model.eval()
        logger.info("Model loaded on device: %s", self.config.device)

    # ------------------------------------------------------------------
    # Inference
    # ------------------------------------------------------------------

    def infer(
        self,
        frames: list[Image.Image],
        prompt: str,
    ) -> AgentResponse:
        """
        Run plausibility inference on a list of PIL frames with a text prompt.

        Args:
            frames:  List of PIL Images sampled from the action window.
            prompt:  Structured plausibility prompt (built by PromptBuilder).

        Returns:
            AgentResponse with verdict, confidence, and rationale.
        """
        if self.config.endpoint == InferenceMode.LOCAL:
            return self._infer_local(frames, prompt)
        return self._infer_api(frames, prompt)

    def _infer_local(
        self, frames: list[Image.Image], prompt: str
    ) -> AgentResponse:
        inputs = self._processor(
            text=prompt,
            images=frames if frames else None,
            return_tensors="pt",
        ).to(self.config.device)

        with torch.inference_mode():
            output_ids = self._model.generate(
                **inputs,
                max_new_tokens=self.config.max_tokens,
                temperature=self.config.temperature,
                do_sample=self.config.temperature > 0,
            )

        # Decode only newly generated tokens
        input_len = inputs["input_ids"].shape[-1]
        new_tokens = output_ids[0][input_len:]
        raw_text = self._processor.decode(new_tokens, skip_special_tokens=True)

        return _parse_model_output(raw_text, tokens_used=len(new_tokens))

    def _infer_api(
        self, frames: list[Image.Image], prompt: str
    ) -> AgentResponse:
        content: list[dict] = []

        # Encode frames as base64 image_url blocks
        for frame in frames:
            b64 = _pil_to_base64(frame)
            content.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{b64}"},
            })

        content.append({"type": "text", "text": prompt})

        payload = {
            "model": self.config.model_id,
            "messages": [{"role": "user", "content": content}],
            "max_tokens": self.config.max_tokens,
            "temperature": self.config.temperature,
        }
        headers = {
            "Authorization": f"Bearer {self.config.api_key}",
            "Content-Type": "application/json",
        }

        response = requests.post(
            f"{self.config.api_base_url}/chat/completions",
            json=payload,
            headers=headers,
            timeout=60,
        )
        response.raise_for_status()
        data = response.json()

        raw_text = data["choices"][0]["message"]["content"]
        tokens_used = data.get("usage", {}).get("completion_tokens", 0)
        return _parse_model_output(raw_text, tokens_used=tokens_used)


# ------------------------------------------------------------------
# Helpers
# ------------------------------------------------------------------

def _pil_to_base64(image: Image.Image, quality: int = 85) -> str:
    import io
    buf = io.BytesIO()
    image.save(buf, format="JPEG", quality=quality)
    return base64.b64encode(buf.getvalue()).decode("utf-8")


def _parse_model_output(raw_text: str, tokens_used: int = 0) -> AgentResponse:
    """
    Parse the model's free-text output into a structured AgentResponse.
    Expects the model to produce a response following the PromptBuilder schema.
    """
    from src.parser import OutputParser
    return OutputParser.parse(raw_text, tokens_used=tokens_used)
