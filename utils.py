"""
utils.py
Shared utility functions: logging setup, video I/O, result export.
"""

from __future__ import annotations

import json
import logging
import sys
from datetime import datetime
from pathlib import Path
from typing import Any


def setup_logging(level: str = "INFO", log_file: str | None = None) -> None:
    """Configure root logger with console (and optional file) handlers."""
    fmt = "%(asctime)s | %(levelname)-8s | %(name)s | %(message)s"
    handlers: list[logging.Handler] = [logging.StreamHandler(sys.stdout)]

    if log_file:
        handlers.append(logging.FileHandler(log_file))

    logging.basicConfig(
        level=getattr(logging, level.upper(), logging.INFO),
        format=fmt,
        handlers=handlers,
    )


def load_config(config_path: str = "config.yaml") -> dict[str, Any]:
    """Load YAML config file and return as a dict."""
    try:
        import yaml
    except ImportError as exc:
        raise ImportError("PyYAML is required: pip install pyyaml") from exc

    path = Path(config_path)
    if not path.exists():
        raise FileNotFoundError(f"Config file not found: {config_path}")

    with path.open("r") as f:
        return yaml.safe_load(f) or {}


def save_results(results: list[dict], output_path: str) -> None:
    """Serialize a list of result dicts to a JSON file with a timestamp header."""
    output = {
        "generated_at": datetime.utcnow().isoformat() + "Z",
        "total": len(results),
        "results": results,
    }
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    with open(output_path, "w") as f:
        json.dump(output, f, indent=2)

    logging.getLogger(__name__).info("Results saved to: %s", output_path)


def result_to_dict(result: Any) -> dict[str, Any]:
    """Convert a PipelineResult to a JSON-serializable dict."""
    return {
        "video_path": result.video_path,
        "action": result.action_description,
        "verdict": result.verdict,
        "confidence": result.confidence,
        "rationale": result.rationale,
        "frames_used": result.frames_used,
        "inference_time_s": round(result.inference_time_s, 4),
        "passed": result.passed,
    }


def print_summary(results: list[Any]) -> None:
    """Print a quick pass/fail summary table to stdout."""
    passed = sum(1 for r in results if r.passed)
    failed = len(results) - passed
    print("\n" + "=" * 60)
    print(f"  EVALUATION SUMMARY")
    print("=" * 60)
    print(f"  Total scenarios : {len(results)}")
    print(f"  Passed          : {passed} ({passed / max(len(results), 1):.1%})")
    print(f"  Failed/Uncertain: {failed} ({failed / max(len(results), 1):.1%})")
    print("=" * 60)
    for r in results:
        icon = "✓" if r.passed else "✗"
        print(f"  {icon} [{r.verdict:9s}] {r.confidence:.2%}  {r.action_description}")
    print("=" * 60 + "\n")
