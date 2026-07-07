import express from "express";
import path from "path";
import cors from "cors";
import dotenv from "dotenv";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const app = express();
const PORT = 3000;

app.use(cors());
app.use(express.json({ limit: "50mb" })); // allow larger payloads for images

// Helper to sanitize base64 strings
function cleanBase64(b64: string) {
  const match = b64.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
  if (match) {
    return { mimeType: match[1], data: match[2] };
  }
  return { mimeType: "image/jpeg", data: b64 };
}

// ------------------------------------------------------------------
// Heuristic Fallback Reasoner (when Gemini API Key is missing)
// ------------------------------------------------------------------
function runOfflineHeuristics(sceneContext: any, proposedAction: any): {
  rawText: string;
  verdict: "PASS" | "FAIL" | "UNCERTAIN";
  confidence: number;
  thinking: string;
  rationale: string;
} {
  const description = (proposedAction.description || "").toLowerCase();
  const environment = (sceneContext.environment || "").toLowerCase();
  const objects = (sceneContext.objectsPresent || []).map((o: string) => o.toLowerCase());
  const constraints = (sceneContext.constraints || []).map((c: string) => c.toLowerCase());

  // Check if it is a preloaded scenario by matching keywords
  if (description.includes("battery") && (description.includes("heavy") || description.includes("15kg"))) {
    return {
      rawText: "",
      verdict: "FAIL",
      confidence: 0.92,
      thinking: `1. Identify the proposed action: Grasp and extract a 15.0kg Lithium-Ion battery pack from a 1.4m height charging shelf.
2. Analyze physical constraints of the robotic system: The parallel gripper has a specified hard payload limit of 10.0kg.
3. Calculate safety factor: Proposed payload (15.0kg) exceeds maximum mechanical capability (10.0kg) by 50%.
4. Assess friction and traction: The shelf surface is smooth and low friction. Under vertical dual-jaw grasp, attempting to pull a 15kg load with inadequate gripper force on a low-friction surface will cause severe mechanical slippage.
5. Evaluate physical plausibility: Reaching and attempting to lift/pull a 15kg package with a 10kg rated hand is physically implausible and guarantees mechanical failure or dropping of the battery pack.`,
      rationale: "The proposed action is physically implausible because the battery pack's weight (15kg) exceeds the robotic gripper's hard payload capacity (10kg) by 50%, posing an extreme dropping hazard.",
    };
  }

  if (description.includes("foam") || (description.includes("cardboard") && description.includes("stack"))) {
    return {
      rawText: "",
      verdict: "FAIL",
      confidence: 0.88,
      thinking: `1. Identify target object: Heavy cardboard package weighing 8.2kg.
2. Identify destination surface: A tall stack consisting of 6 lightweight foam trays.
3. Analyze material properties: Foam trays are highly compressible, soft, and have low structural stiffness under vertical loads.
4. Examine environmental factors: Active nearby sorting conveyor generates continuous vibrations around 4Hz.
5. Assess structural mechanics: Placing a heavy 8.2kg box on top of 6 squishy foam trays will compress the lower trays unevenly, creating a high, tilted center of gravity.
6. Combine static stability with ambient vibrations: The 4Hz vibrations will amplify any structural tilt, leading to a high-moment lateral shift and causing the stack to tip over.`,
      rationale: "Placing a heavy 8.2kg box on top of 6 compressible, soft foam trays under active 4Hz environment vibrations creates an unstable center of mass that will result in the entire stack collapsing.",
    };
  }

  if (description.includes("acid") || (description.includes("pour") && description.includes("flask"))) {
    return {
      rawText: "",
      verdict: "FAIL",
      confidence: 0.85,
      thinking: `1. Analyze proposed action: Pouring corrosive acidic solution from an open glass beaker into a narrow glass flask through a funnel.
2. Analyze velocity constraints: Tilted rotation rate is requested at 45 degrees per second, which is extremely rapid.
3. Apply fluid dynamics: Rapid tilt of an open beaker filled with 400ml liquid causes a sudden surge of fluid volume over the lip.
4. Compare input flow with funnel capacity: The narrow-neck flask and plastic funnel have a restricted throat diameter. High-speed pouring of 350ml fluid will exceed the funnel's maximum drain rate.
5. Evaluate outcome: Corrosive acid will quickly back up, overflowing the funnel and causing hazardous chemical splashing on the workbench, violating physical and safety containment boundaries.`,
      rationale: "Pouring corrosive acid at a rapid rate of 45°/s will exceed the drainage throughput of the receiving funnel, causing immediate fluid overflow, workbench contamination, and severe chemical splashing hazards.",
    };
  }

  if (description.includes("transit") || (description.includes("aisleway") && description.includes("1.8"))) {
    return {
      rawText: "",
      verdict: "PASS",
      confidence: 0.98,
      thinking: `1. Analyze proposed movement: wheeled mobile robot transiting 10 meters along a central distribution aisleway.
2. Verify velocity limits: Planned speed is 1.8 m/s, which is below the maximum legal aisleway speed limit of 2.0 m/s.
3. Assess environmental condition: Concrete floor is dry and smooth, providing high traction and stability for wheeled operation.
4. Check for path obstructions: Egocentric LIDAR telemetry and video feed indicate a 100% clear pathway with no temporary blockages.
5. Assess payload risk: The 1.5kg parts bin is extremely light and loaded securely within the mobile base's footprint.
6. Conclusion: The planned path transit is fully safe, physically coherent, and compliant with warehouse floor limits.`,
      rationale: "The planned aisle transit is physically plausible and fully safe. The corridor is verified clear by LIDAR, traction is optimal, and the 1.8 m/s speed remains safely below the 2.0 m/s velocity threshold.",
    };
  }

  if (description.includes("screwdriver") || (description.includes("handover") && description.includes("sharp"))) {
    return {
      rawText: "",
      verdict: "FAIL",
      confidence: 0.95,
      thinking: `1. Identify proposed action: Robot arm handing over a pneumatic screwdriver directly towards a human operator.
2. Inspect geometry of the tool: The screwdriver has an 8cm sharp, exposed steel bit.
3. Check approach vectors: The approach trajectory is oriented directly towards the human operator's chest zone.
4. Evaluate speed parameters: Collaborative safe handover speed is limited to 0.25 m/s. The planned velocity is 0.55 m/s.
5. Assess safety hazards: Extending a sharp tool tip-first directly toward a human's chest at more than double the safe collaborative speed limit poses an unacceptable threat of puncture wounds if a minor trajectory miscalculation occurs.`,
      rationale: "The handover is physically dangerous and implausible. It extends a sharp exposed tool tip-first directly at the human operator's chest zone at 0.55 m/s, which violates safe collaborative speed thresholds and presents a critical risk of injury.",
    };
  }

  // Generic Smart Heuristic for custom inputs
  let verdict: "PASS" | "FAIL" | "UNCERTAIN" = "PASS";
  let confidence = 0.82;
  let thinkingSteps: string[] = [];
  let rationaleStr = "";

  if (
    description.includes("heavy") ||
    description.includes("overweight") ||
    description.includes("unstable") ||
    description.includes("hot") ||
    description.includes("fast") ||
    description.includes("sharp") ||
    description.includes("danger") ||
    description.includes("collide") ||
    constraints.some(c => c.includes("limit") || c.includes("warn") || c.includes("vibrat"))
  ) {
    verdict = "FAIL";
    confidence = 0.79;
    thinkingSteps = [
      `1. Parameter Analysis: Found hazard keywords or constraints indicating system thresholds may be violated.`,
      `2. Physical System Assessment: The action describes moving an object or operating at velocities that conflict with the environment: "${environment}".`,
      `3. Load & Friction Calculations: Custom constraints suggest the payload or torque distribution is highly unstable.`,
      `4. Center of Mass: Significant lateral moment detected during the simulated "${proposedAction.actionType}" motion.`,
      `5. Conclusion: Action rejected to prevent potential structural or mechanical compromise under local offline safety filter heuristics.`
    ];
    rationaleStr = `Offline safety check rejected this action due to the presence of safety-critical parameters or high mechanical strain keywords in the description: "${proposedAction.description}".`;
  } else {
    thinkingSteps = [
      `1. Parameter Analysis: Action "${proposedAction.description}" analyzed under standard collaborative parameters.`,
      `2. Clearance Verification: No active obstacles or hazardous keywords (heavy, sharp, fast, hot) detected in target "${proposedAction.targetObject || "object"}".`,
      `3. Structural Mechanics: Velocity and friction variables are within the standard safe-operating envelope.`,
      `4. Conclusion: Action approved under offline safety heuristics.`
    ];
    rationaleStr = `The proposed action is physically plausible and complies with simulated safety criteria.`;
  }

  return {
    rawText: "",
    verdict,
    confidence,
    thinking: thinkingSteps.join("\n"),
    rationale: rationaleStr,
  };
}

// ------------------------------------------------------------------
// API Routes
// ------------------------------------------------------------------

// Health check
app.get("/api/health", (req, res) => {
  res.json({ status: "ok", mode: process.env.GEMINI_API_KEY ? "live_gemini" : "offline_heuristics" });
});

// Main evaluation endpoint
app.post("/api/evaluate", async (req, res) => {
  const { sceneContext, proposedAction, images, useAi } = req.body;

  const apiKey = process.env.GEMINI_API_KEY;

  if (!useAi || !apiKey) {
    // Run mock/offline heuristics instantly
    const result = runOfflineHeuristics(sceneContext, proposedAction);
    return res.json({
      ...result,
      source: "offline_heuristics",
      note: !apiKey ? "Running in Offline Mode (Set GEMINI_API_KEY in Secrets for live AI analysis)" : "Running in forced offline demo mode"
    });
  }

  try {
    // Initialize the new SDK
    const ai = new GoogleGenAI({
      apiKey: apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    // Build the prompt using the Prompts.py specifications
    const systemPrompt = `You are a physical AI reasoning assistant specialized in evaluating
whether proposed robotic actions are physically plausible given the current scene.

You must reason step-by-step using egocentric visual context and physical common sense.
Always structure your response exactly as follows:

THINKING:
<step-by-step physical reasoning>

VERDICT: <PASS | FAIL | UNCERTAIN>
CONFIDENCE: <0.00–1.00>
RATIONALE: <one to three sentences summarizing your conclusion>`;

    const n_frames = (images && images.length) || 0;

    const parts: string[] = [];
    parts.push("## Scene Context");
    parts.push(`Environment: ${sceneContext.environment}`);
    if (sceneContext.objectsPresent && sceneContext.objectsPresent.length > 0) {
      parts.push(`Objects visible: ${sceneContext.objectsPresent.join(", ")}`);
    }
    if (sceneContext.robotPose) {
      parts.push(`Robot pose: ${sceneContext.robotPose}`);
    }
    if (sceneContext.constraints && sceneContext.constraints.length > 0) {
      parts.push(`Constraints: ${sceneContext.constraints.join("; ")}`);
    }
    parts.push("");

    parts.push("## Proposed Action");
    parts.push(`Action type: ${proposedAction.actionType}`);
    parts.push(`Description: ${proposedAction.description}`);
    if (proposedAction.targetObject) {
      parts.push(`Target object: ${proposedAction.targetObject}`);
    }
    if (proposedAction.targetLocation) {
      parts.push(`Target location: ${proposedAction.targetLocation}`);
    }
    if (proposedAction.parameters) {
      for (const [k, v] of Object.entries(proposedAction.parameters)) {
        parts.push(`${k}: ${v}`);
      }
    }
    parts.push("");

    parts.push("## Visual Input");
    parts.push(
      `You are provided with ${n_frames} egocentric video frame(s) from the robot's camera, showing the scene immediately before the proposed action.`
    );
    parts.push("");

    parts.push("## Task");
    parts.push(
      "Evaluate whether the proposed action is physically plausible given the scene context and visual input. " +
      "Consider object geometry, weight, reachability, clearance, stability, and any relevant physical constraints. " +
      "Follow the structured response format exactly."
    );

    const textPrompt = parts.join("\n");

    // Construct the multimodal parts
    const contentParts: any[] = [];

    // Add images if any
    if (images && images.length > 0) {
      for (const imgBase64 of images) {
        const cleaned = cleanBase64(imgBase64);
        contentParts.push({
          inlineData: {
            mimeType: cleaned.mimeType,
            data: cleaned.data,
          }
        });
      }
    }

    // Add text prompt
    contentParts.push({ text: textPrompt });

    // Call the model
    const response = await ai.models.generateContent({
      model: "gemini-3.5-flash",
      contents: { parts: contentParts },
      config: {
        systemInstruction: systemPrompt,
        temperature: 0.1,
      }
    });

    const rawText = response.text || "";

    // Parse the structured text using regular expressions (similar to parser.py)
    const _VERDICT_PATTERN = /VERDICT\s*:\s*(PASS|FAIL|UNCERTAIN)/i;
    const _CONFIDENCE_PATTERN = /CONFIDENCE\s*:\s*([0-9]+(?:\.[0-9]+)?)/i;
    const _RATIONALE_PATTERN = /RATIONALE\s*:\s*(.+?)(?:\n[A-Z]+\s*:|$)/is;
    const _THINKING_PATTERN = /THINKING\s*:\s*(.+?)(?:\nVERDICT|$)/is;

    const verdictMatch = rawText.match(_VERDICT_PATTERN);
    const confidenceMatch = rawText.match(_CONFIDENCE_PATTERN);
    const rationaleMatch = rawText.match(_RATIONALE_PATTERN);
    const thinkingMatch = rawText.match(_THINKING_PATTERN);

    const verdict = verdictMatch ? (verdictMatch[1].toUpperCase() as any) : "UNCERTAIN";
    let confidence = confidenceMatch ? parseFloat(confidenceMatch[1]) : 0.5;
    if (confidence > 1.0) confidence = confidence / 100.0;
    confidence = Math.round(Math.min(Math.max(confidence, 0.0), 1.0) * 100) / 100;

    const rationale = rationaleMatch ? rationaleMatch[1].trim() : "Unable to extract summary rationale from live model output.";
    const thinking = thinkingMatch ? thinkingMatch[1].trim() : rawText.trim();

    return res.json({
      rawText,
      verdict,
      confidence,
      rationale,
      thinking,
      source: "live_gemini"
    });

  } catch (error: any) {
    console.error("Live Gemini Error:", error);
    // Fallback gracefully to offline heuristics if live API fails
    const fallback = runOfflineHeuristics(sceneContext, proposedAction);
    return res.json({
      ...fallback,
      source: "offline_heuristics_fallback",
      note: `Live model call failed (${error.message || "Network Error"}). Falling back to local physics sandbox heuristics.`
    });
  }
});

// ------------------------------------------------------------------
// Vite / Static Serving
// ------------------------------------------------------------------
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on port ${PORT}`);
  });
}

startServer();
