"""
parser.py
Parses Cosmos Reason 2 free-text output into structured AgentResponse objects.
"""

from __future__ import annotations

import logging
import re
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from src.agent import AgentResponse

logger = logging.getLogger(__name__)

_VERDICT_PATTERN = re.compile(
    r"VERDICT\s*:\s*(PASS|FAIL|UNCERTAIN)", re.IGNORECASE
)
_CONFIDENCE_PATTERN = re.compile(
    r"CONFIDENCE\s*:\s*([0-9]+(?:\.[0-9]+)?)", re.IGNORECASE
)
_RATIONALE_PATTERN = re.compile(
    r"RATIONALE\s*:\s*(.+?)(?:\n[A-Z]+\s*:|$)", re.IGNORECASE | re.DOTALL
)


class OutputParser:
    """
    Parses structured model output into an AgentResponse.

    Expected model output format:
        THINKING:
        <reasoning steps>

        VERDICT: PASS | FAIL | UNCERTAIN
        CONFIDENCE: 0.00–1.00
        RATIONALE: <one to three sentence summary>
    """

    @staticmethod
    def parse(raw_text: str, tokens_used: int = 0) -> "AgentResponse":
        # Import here to avoid circular dependency
        from src.agent import AgentResponse

        verdict = OutputParser._extract_verdict(raw_text)
        confidence = OutputParser._extract_confidence(raw_text)
        rationale = OutputParser._extract_rationale(raw_text)

        if verdict == "UNCERTAIN":
            logger.warning("Model returned UNCERTAIN verdict. Confidence: %.2f", confidence)

        return AgentResponse(
            raw_text=raw_text,
            verdict=verdict,
            confidence=confidence,
            rationale=rationale,
            tokens_used=tokens_used,
        )

    @staticmethod
    def _extract_verdict(text: str) -> str:
        match = _VERDICT_PATTERN.search(text)
        if match:
            return match.group(1).upper()
        logger.warning("Could not extract VERDICT from model output; defaulting to UNCERTAIN.")
        return "UNCERTAIN"

    @staticmethod
    def _extract_confidence(text: str) -> float:
        match = _CONFIDENCE_PATTERN.search(text)
        if match:
            value = float(match.group(1))
            # Normalize if expressed as percentage (e.g., 87 → 0.87)
            if value > 1.0:
                value = value / 100.0
            return round(min(max(value, 0.0), 1.0), 4)
        logger.warning("Could not extract CONFIDENCE; defaulting to 0.5.")
        return 0.5

    @staticmethod
    def _extract_rationale(text: str) -> str:
        match = _RATIONALE_PATTERN.search(text)
        if match:
            return match.group(1).strip()
        # Fallback: return last non-empty line
        lines = [l.strip() for l in text.splitlines() if l.strip()]
        return lines[-1] if lines else "No rationale extracted."
