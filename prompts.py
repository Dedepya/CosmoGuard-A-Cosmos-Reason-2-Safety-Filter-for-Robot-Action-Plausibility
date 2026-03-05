"""
prompts.py
Structured prompt templates for Cosmos Reason 2 physical plausibility evaluation.
Follows the Cosmos Reason 2 Prompt Guide recipe.
"""

from __future__ import annotations

from dataclasses import dataclass
from enum import Enum
from typing import Optional


class ActionType(str, Enum):
    GRASP = "grasp"
    PLACEMENT = "placement"
    TRANSIT = "transit"
    PUSH = "push"
    POUR = "pour"
    HANDOVER = "handover"
    CUSTOM = "custom"


@dataclass
class SceneContext:
    """Structured description of the current scene state."""
    environment: str          # e.g., "warehouse shelf, 1.2m height"
    objects_present: list[str]
    robot_pose: Optional[str] = None
    constraints: Optional[list[str]] = None


@dataclass
class ProposedAction:
    """The action being evaluated for physical plausibility."""
    action_type: ActionType
    description: str          # e.g., "pick up red box from top shelf"
    target_object: Optional[str] = None
    target_location: Optional[str] = None
    parameters: Optional[dict] = None


SYSTEM_PROMPT = """You are a physical AI reasoning assistant specialized in evaluating
whether proposed robotic actions are physically plausible given the current scene.

You must reason step-by-step using egocentric visual context and physical common sense.
Always structure your response exactly as follows:

THINKING:
<step-by-step physical reasoning>

VERDICT: <PASS | FAIL | UNCERTAIN>
CONFIDENCE: <0.00–1.00>
RATIONALE: <one to three sentences summarizing your conclusion>
"""


class PromptBuilder:
    """
    Builds structured prompts for Cosmos Reason 2 plausibility queries.

    Example:
        builder = PromptBuilder()
        prompt = builder.build(scene, action, n_frames=4)
    """

    def __init__(self, system_prompt: str = SYSTEM_PROMPT):
        self.system_prompt = system_prompt

    def build(
        self,
        scene: SceneContext,
        action: ProposedAction,
        n_frames: int = 4,
        additional_context: Optional[str] = None,
    ) -> str:
        """
        Construct the full inference prompt.

        Args:
            scene:              Current scene context.
            action:             Proposed action to evaluate.
            n_frames:           Number of video frames provided as visual input.
            additional_context: Any extra free-text context to append.

        Returns:
            Formatted prompt string ready for model input.
        """
        parts = [self.system_prompt.strip(), ""]

        # Scene description
        parts.append("## Scene Context")
        parts.append(f"Environment: {scene.environment}")

        if scene.objects_present:
            objects_str = ", ".join(scene.objects_present)
            parts.append(f"Objects visible: {objects_str}")

        if scene.robot_pose:
            parts.append(f"Robot pose: {scene.robot_pose}")

        if scene.constraints:
            constraints_str = "; ".join(scene.constraints)
            parts.append(f"Constraints: {constraints_str}")

        parts.append("")

        # Proposed action
        parts.append("## Proposed Action")
        parts.append(f"Action type: {action.action_type.value}")
        parts.append(f"Description: {action.description}")

        if action.target_object:
            parts.append(f"Target object: {action.target_object}")

        if action.target_location:
            parts.append(f"Target location: {action.target_location}")

        if action.parameters:
            for k, v in action.parameters.items():
                parts.append(f"{k}: {v}")

        parts.append("")

        # Visual context note
        parts.append("## Visual Input")
        parts.append(
            f"You are provided with {n_frames} egocentric video frame(s) "
            "from the robot's camera, showing the scene immediately before "
            "the proposed action."
        )
        parts.append("")

        # Additional context
        if additional_context:
            parts.append("## Additional Context")
            parts.append(additional_context)
            parts.append("")

        # Task instruction
        parts.append("## Task")
        parts.append(
            "Evaluate whether the proposed action is physically plausible "
            "given the scene context and visual input. "
            "Consider object geometry, weight, reachability, clearance, "
            "stability, and any relevant physical constraints. "
            "Follow the structured response format exactly."
        )

        return "\n".join(parts)

    def build_batch(
        self,
        scenarios: list[tuple[SceneContext, ProposedAction]],
        n_frames: int = 4,
    ) -> list[str]:
        """Build prompts for a list of (scene, action) pairs."""
        return [self.build(scene, action, n_frames) for scene, action in scenarios]
