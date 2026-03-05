"""
tests/test_pipeline.py
Unit tests for prompt building, output parsing, and pipeline configuration.
These tests use mocks so no GPU or model download is required to run them.
"""

from __future__ import annotations

import sys
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.parser import OutputParser
from src.prompts import ActionType, ProposedAction, PromptBuilder, SceneContext


# ------------------------------------------------------------------
# PromptBuilder Tests
# ------------------------------------------------------------------

class TestPromptBuilder:
    def setup_method(self):
        self.builder = PromptBuilder()
        self.scene = SceneContext(
            environment="warehouse shelf, 1.2m height",
            objects_present=["red box", "blue crate"],
            robot_pose="arm extended, gripper open",
            constraints=["max payload 5kg"],
        )
        self.action = ProposedAction(
            action_type=ActionType.GRASP,
            description="pick up red box from top shelf",
            target_object="red box",
        )

    def test_prompt_contains_environment(self):
        prompt = self.builder.build(self.scene, self.action)
        assert "warehouse shelf" in prompt

    def test_prompt_contains_action_description(self):
        prompt = self.builder.build(self.scene, self.action)
        assert "pick up red box" in prompt

    def test_prompt_contains_objects(self):
        prompt = self.builder.build(self.scene, self.action)
        assert "red box" in prompt
        assert "blue crate" in prompt

    def test_prompt_contains_constraints(self):
        prompt = self.builder.build(self.scene, self.action)
        assert "max payload 5kg" in prompt

    def test_prompt_contains_frame_count(self):
        prompt = self.builder.build(self.scene, self.action, n_frames=6)
        assert "6 egocentric video frame" in prompt

    def test_build_batch_returns_correct_length(self):
        pairs = [(self.scene, self.action)] * 4
        prompts = self.builder.build_batch(pairs)
        assert len(prompts) == 4


# ------------------------------------------------------------------
# OutputParser Tests
# ------------------------------------------------------------------

class TestOutputParser:
    def test_parse_pass_verdict(self):
        text = (
            "THINKING:\nThe box is reachable.\n\n"
            "VERDICT: PASS\n"
            "CONFIDENCE: 0.92\n"
            "RATIONALE: The action is physically feasible given the scene geometry."
        )
        result = OutputParser.parse(text)
        assert result.verdict == "PASS"
        assert result.confidence == pytest.approx(0.92)
        assert "physically feasible" in result.rationale

    def test_parse_fail_verdict(self):
        text = (
            "VERDICT: FAIL\n"
            "CONFIDENCE: 0.88\n"
            "RATIONALE: The object is outside the robot's reach envelope."
        )
        result = OutputParser.parse(text)
        assert result.verdict == "FAIL"
        assert result.confidence == pytest.approx(0.88)

    def test_parse_uncertain_verdict(self):
        text = (
            "VERDICT: UNCERTAIN\n"
            "CONFIDENCE: 0.55\n"
            "RATIONALE: Insufficient visual information to determine feasibility."
        )
        result = OutputParser.parse(text)
        assert result.verdict == "UNCERTAIN"

    def test_parse_percentage_confidence(self):
        text = "VERDICT: PASS\nCONFIDENCE: 87\nRATIONALE: Plausible."
        result = OutputParser.parse(text)
        assert result.confidence == pytest.approx(0.87)

    def test_parse_missing_verdict_defaults_uncertain(self):
        text = "The robot might be able to do this. It looks feasible."
        result = OutputParser.parse(text)
        assert result.verdict == "UNCERTAIN"

    def test_parse_missing_confidence_defaults_half(self):
        text = "VERDICT: PASS\nRATIONALE: Looks good."
        result = OutputParser.parse(text)
        assert result.confidence == pytest.approx(0.5)

    def test_tokens_used_propagated(self):
        text = "VERDICT: PASS\nCONFIDENCE: 0.9\nRATIONALE: Fine."
        result = OutputParser.parse(text, tokens_used=128)
        assert result.tokens_used == 128


# ------------------------------------------------------------------
# PipelineResult Tests
# ------------------------------------------------------------------

class TestPipelineResult:
    def _make_result(self, verdict="PASS", confidence=0.85):
        from src.pipeline import PipelineResult
        from src.agent import AgentResponse
        raw = AgentResponse(raw_text="", verdict=verdict, confidence=confidence, rationale="ok")
        return PipelineResult(
            video_path="test.mp4",
            action_description="pick up box",
            verdict=verdict,
            confidence=confidence,
            rationale="ok",
            frames_used=4,
            inference_time_s=1.2,
            raw_response=raw,
        )

    def test_passed_true_for_pass_above_threshold(self):
        result = self._make_result("PASS", 0.85)
        assert result.passed is True

    def test_passed_false_for_fail(self):
        result = self._make_result("FAIL", 0.95)
        assert result.passed is False

    def test_passed_false_for_low_confidence_pass(self):
        result = self._make_result("PASS", 0.50)
        assert result.passed is False

    def test_str_representation(self):
        result = self._make_result("PASS", 0.90)
        text = str(result)
        assert "pick up box" in text
        assert "PASS" in text
