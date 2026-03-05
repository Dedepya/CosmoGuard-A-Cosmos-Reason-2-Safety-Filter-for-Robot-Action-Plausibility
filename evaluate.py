"""
scripts/evaluate.py
Batch evaluation over a dataset of video clips and labelled actions.

Dataset JSON format:
[
  {
    "video_path": "data/clips/grasp_001.mp4",
    "action": "pick up red box",
    "action_type": "grasp",
    "environment": "warehouse shelf",
    "objects": ["red box", "blue crate", "shelf"],
    "ground_truth": "PASS"
  },
  ...
]

Usage:
    python scripts/evaluate.py --dataset data/eval_set.json --output results/eval.json
"""

from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.agent import AgentConfig, InferenceMode
from src.pipeline import PipelineConfig, PlausibilityPipeline
from src.prompts import ActionType, ProposedAction, SceneContext
from src.utils import load_config, print_summary, result_to_dict, save_results, setup_logging

logger = logging.getLogger(__name__)


def compute_metrics(results_with_gt: list[dict]) -> dict:
    """Compute accuracy, precision, recall, and F1 against ground truth labels."""
    tp = fp = tn = fn = 0
    for entry in results_with_gt:
        predicted = entry["result"]["verdict"]
        gt = entry["ground_truth"]
        pred_pass = predicted == "PASS"
        gt_pass = gt == "PASS"
        if pred_pass and gt_pass:
            tp += 1
        elif pred_pass and not gt_pass:
            fp += 1
        elif not pred_pass and not gt_pass:
            tn += 1
        else:
            fn += 1

    total = tp + fp + tn + fn
    accuracy = (tp + tn) / total if total else 0
    precision = tp / (tp + fp) if (tp + fp) else 0
    recall = tp / (tp + fn) if (tp + fn) else 0
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) else 0

    return {
        "accuracy": round(accuracy, 4),
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "tp": tp, "fp": fp, "tn": tn, "fn": fn,
        "total": total,
    }


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Batch evaluation for the plausibility pipeline.")
    parser.add_argument("--dataset", required=True, help="Path to evaluation dataset JSON.")
    parser.add_argument("--output", default="results/eval.json", help="Output path for results JSON.")
    parser.add_argument("--mode", default="local", choices=["local", "nvidia_api"])
    parser.add_argument("--config", default="config.yaml")
    parser.add_argument("--log-level", default="INFO")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    setup_logging(level=args.log_level)

    dataset_path = Path(args.dataset)
    if not dataset_path.exists():
        logger.error("Dataset not found: %s", dataset_path)
        return 1

    with dataset_path.open() as f:
        dataset = json.load(f)

    logger.info("Loaded %d evaluation scenarios.", len(dataset))

    try:
        cfg = load_config(args.config)
    except FileNotFoundError:
        cfg = {}

    model_cfg = cfg.get("model", {})
    pipeline_cfg = cfg.get("pipeline", {})

    config = PipelineConfig(
        fps_sample_rate=pipeline_cfg.get("fps_sample_rate", 2.0),
        max_frames=pipeline_cfg.get("max_frames", 8),
        confidence_threshold=pipeline_cfg.get("confidence_threshold", 0.75),
        agent=AgentConfig(
            endpoint=InferenceMode(args.mode),
            model_id=model_cfg.get("model_id", "nvidia/cosmos-reason2"),
            max_tokens=model_cfg.get("max_tokens", 512),
            device=pipeline_cfg.get("device", "cuda"),
        ),
    )

    pipeline = PlausibilityPipeline(config)

    enriched_results = []
    pipeline_results = []

    for entry in dataset:
        scene = SceneContext(
            environment=entry.get("environment", "unspecified"),
            objects_present=entry.get("objects", []),
        )
        action = ProposedAction(
            action_type=ActionType(entry.get("action_type", "custom")),
            description=entry["action"],
        )
        result = pipeline.run(
            video_path=entry["video_path"],
            action=action,
            scene=scene,
        )
        pipeline_results.append(result)
        enriched_results.append({
            "result": result_to_dict(result),
            "ground_truth": entry.get("ground_truth", "UNKNOWN"),
        })

    # Compute metrics where ground truth is available
    labelled = [e for e in enriched_results if e["ground_truth"] != "UNKNOWN"]
    metrics = compute_metrics(labelled) if labelled else {}

    print_summary(pipeline_results)

    if metrics:
        print("Evaluation Metrics:")
        for k, v in metrics.items():
            print(f"  {k:12s}: {v}")

    save_results(
        [{"metrics": metrics, "scenarios": enriched_results}],
        args.output,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
