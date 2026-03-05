"""
main.py
Command-line entry point for the Cosmos Cookoff plausibility pipeline.

Usage:
    python main.py --video path/to/clip.mp4 --action "pick up red box"
    python main.py --video clip.mp4 --action "place box on shelf" --mode nvidia_api
    python main.py --help
"""

from __future__ import annotations

import argparse
import sys

from src.agent import AgentConfig, InferenceMode
from src.pipeline import PipelineConfig, PlausibilityPipeline
from src.prompts import ActionType, ProposedAction, SceneContext
from src.utils import load_config, result_to_dict, save_results, setup_logging


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Cosmos Reason 2 — Physical Plausibility Evaluation Agent",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  python main.py --video demo.mp4 --action "pick up red box"
  python main.py --video demo.mp4 --action "place box on shelf" --mode nvidia_api
  python main.py --video demo.mp4 --action "push cart" --output results/result.json
        """,
    )
    parser.add_argument("--video", required=True, help="Path to input video file.")
    parser.add_argument("--action", required=True, help="Description of the proposed robot action.")
    parser.add_argument(
        "--action-type",
        default="custom",
        choices=[t.value for t in ActionType],
        help="Category of the proposed action (default: custom).",
    )
    parser.add_argument(
        "--environment",
        default="warehouse environment",
        help="Text description of the scene environment.",
    )
    parser.add_argument(
        "--objects",
        nargs="*",
        default=[],
        help="Space-separated list of objects visible in the scene.",
    )
    parser.add_argument(
        "--mode",
        default="local",
        choices=["local", "nvidia_api"],
        help="Inference mode: 'local' (default) or 'nvidia_api'.",
    )
    parser.add_argument(
        "--config",
        default="config.yaml",
        help="Path to YAML configuration file (default: config.yaml).",
    )
    parser.add_argument(
        "--output",
        default=None,
        help="Optional path to save JSON result (e.g., results/output.json).",
    )
    parser.add_argument(
        "--log-level",
        default="INFO",
        choices=["DEBUG", "INFO", "WARNING", "ERROR"],
        help="Logging verbosity (default: INFO).",
    )
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    setup_logging(level=args.log_level)

    # Load config file if present; fall back to defaults gracefully
    try:
        cfg = load_config(args.config)
    except FileNotFoundError:
        cfg = {}

    model_cfg = cfg.get("model", {})
    pipeline_cfg = cfg.get("pipeline", {})

    agent_config = AgentConfig(
        endpoint=InferenceMode(args.mode),
        model_id=model_cfg.get("model_id", "nvidia/cosmos-reason2"),
        max_tokens=model_cfg.get("max_tokens", 512),
        temperature=model_cfg.get("temperature", 0.2),
        device=pipeline_cfg.get("device", "cuda"),
    )

    config = PipelineConfig(
        fps_sample_rate=pipeline_cfg.get("fps_sample_rate", 2.0),
        max_frames=pipeline_cfg.get("max_frames", 8),
        confidence_threshold=pipeline_cfg.get("confidence_threshold", 0.75),
        agent=agent_config,
    )

    scene = SceneContext(
        environment=args.environment,
        objects_present=args.objects,
    )

    action = ProposedAction(
        action_type=ActionType(args.action_type),
        description=args.action,
    )

    pipeline = PlausibilityPipeline(config)
    result = pipeline.run(video_path=args.video, action=action, scene=scene)

    print("\n" + str(result) + "\n")

    if args.output:
        save_results([result_to_dict(result)], args.output)

    return 0 if result.passed else 1


if __name__ == "__main__":
    sys.exit(main())
