"""
pipeline.py
End-to-end plausibility pipeline: video → frames → prompt → inference → result.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

import cv2
from PIL import Image

from src.agent import AgentConfig, AgentResponse, CosmosReasonAgent, InferenceMode
from src.prompts import ActionType, ProposedAction, PromptBuilder, SceneContext

logger = logging.getLogger(__name__)


@dataclass
class PipelineConfig:
    fps_sample_rate: float = 2.0         # Frames per second to extract
    max_frames: int = 8                  # Cap on frames sent to model
    confidence_threshold: float = 0.75  # Below this → treat as UNCERTAIN
    agent: AgentConfig = field(default_factory=AgentConfig)


@dataclass
class PipelineResult:
    video_path: str
    action_description: str
    verdict: str                   # PASS | FAIL | UNCERTAIN
    confidence: float
    rationale: str
    frames_used: int
    inference_time_s: float
    raw_response: AgentResponse

    @property
    def passed(self) -> bool:
        return self.verdict == "PASS" and self.confidence >= 0.75

    def __str__(self) -> str:
        status = "✓ PASS" if self.passed else "✗ FAIL/UNCERTAIN"
        return (
            f"[{status}] {self.action_description}\n"
            f"  Verdict:    {self.verdict} (confidence: {self.confidence:.2%})\n"
            f"  Rationale:  {self.rationale}\n"
            f"  Frames:     {self.frames_used} | "
            f"Latency: {self.inference_time_s:.2f}s"
        )


class PlausibilityPipeline:
    """
    Orchestrates the full plausibility evaluation workflow.

    Usage:
        config = PipelineConfig()
        pipeline = PlausibilityPipeline(config)
        result = pipeline.run(
            video_path="clip.mp4",
            action=ProposedAction(ActionType.GRASP, "pick up red box"),
            scene=SceneContext("warehouse", ["red box", "shelf"]),
        )
        print(result)
    """

    def __init__(self, config: PipelineConfig):
        self.config = config
        self.agent = CosmosReasonAgent(config.agent)
        self.prompt_builder = PromptBuilder()

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def run(
        self,
        video_path: str,
        action: ProposedAction,
        scene: SceneContext,
        additional_context: Optional[str] = None,
    ) -> PipelineResult:
        """
        Run end-to-end plausibility evaluation on a video clip.

        Args:
            video_path:          Path to the input video file.
            action:              Proposed action to evaluate.
            scene:               Current scene context.
            additional_context:  Optional free-text context.

        Returns:
            PipelineResult with verdict, confidence, and rationale.
        """
        logger.info("Running pipeline on: %s | Action: %s", video_path, action.description)

        frames = self._sample_frames(video_path)
        prompt = self.prompt_builder.build(
            scene, action, n_frames=len(frames), additional_context=additional_context
        )

        t0 = time.perf_counter()
        response = self.agent.infer(frames, prompt)
        elapsed = time.perf_counter() - t0

        # Apply confidence threshold
        verdict = response.verdict
        if verdict != "FAIL" and response.confidence < self.config.confidence_threshold:
            verdict = "UNCERTAIN"
            logger.warning(
                "Confidence %.2f below threshold %.2f; overriding verdict to UNCERTAIN.",
                response.confidence,
                self.config.confidence_threshold,
            )

        return PipelineResult(
            video_path=str(video_path),
            action_description=action.description,
            verdict=verdict,
            confidence=response.confidence,
            rationale=response.rationale,
            frames_used=len(frames),
            inference_time_s=elapsed,
            raw_response=response,
        )

    def run_batch(
        self,
        jobs: list[dict],
    ) -> list[PipelineResult]:
        """
        Run the pipeline over a list of job dicts, each containing:
            {"video_path": str, "action": ProposedAction, "scene": SceneContext}

        Returns a list of PipelineResults in the same order.
        """
        results = []
        for i, job in enumerate(jobs, 1):
            logger.info("Processing job %d/%d", i, len(jobs))
            try:
                result = self.run(
                    video_path=job["video_path"],
                    action=job["action"],
                    scene=job["scene"],
                    additional_context=job.get("additional_context"),
                )
            except Exception as exc:  # noqa: BLE001
                logger.error("Job %d failed: %s", i, exc)
                result = _make_error_result(job, str(exc))
            results.append(result)
        return results

    # ------------------------------------------------------------------
    # Frame Sampling
    # ------------------------------------------------------------------

    def _sample_frames(self, video_path: str) -> list[Image.Image]:
        """
        Extract frames from a video at the configured sample rate.
        Returns a list of PIL Images capped at max_frames.
        """
        path = Path(video_path)
        if not path.exists():
            raise FileNotFoundError(f"Video not found: {video_path}")

        cap = cv2.VideoCapture(str(path))
        if not cap.isOpened():
            raise RuntimeError(f"Cannot open video: {video_path}")

        try:
            video_fps = cap.get(cv2.CAP_PROP_FPS) or 30.0
            frame_interval = max(1, int(video_fps / self.config.fps_sample_rate))

            frames: list[Image.Image] = []
            frame_idx = 0

            while True:
                ret, bgr = cap.read()
                if not ret:
                    break
                if frame_idx % frame_interval == 0:
                    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)
                    frames.append(Image.fromarray(rgb))
                    if len(frames) >= self.config.max_frames:
                        break
                frame_idx += 1

        finally:
            cap.release()

        if not frames:
            raise ValueError(f"No frames could be extracted from: {video_path}")

        logger.debug("Extracted %d frames from %s", len(frames), video_path)
        return frames


# ------------------------------------------------------------------
# Error Fallback
# ------------------------------------------------------------------

def _make_error_result(job: dict, error_msg: str) -> PipelineResult:
    from src.agent import AgentResponse
    dummy = AgentResponse(
        raw_text=error_msg,
        verdict="UNCERTAIN",
        confidence=0.0,
        rationale=f"Pipeline error: {error_msg}",
    )
    return PipelineResult(
        video_path=str(job.get("video_path", "unknown")),
        action_description=job.get("action", ProposedAction(ActionType.CUSTOM, "unknown")).description,
        verdict="UNCERTAIN",
        confidence=0.0,
        rationale=f"Pipeline error: {error_msg}",
        frames_used=0,
        inference_time_s=0.0,
        raw_response=dummy,
    )
