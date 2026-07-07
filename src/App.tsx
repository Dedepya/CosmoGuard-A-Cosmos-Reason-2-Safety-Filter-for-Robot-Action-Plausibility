import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  ShieldAlert,
  ShieldCheck,
  Cpu,
  RefreshCw,
  Sliders,
  Camera,
  Layers,
  Terminal,
  HelpCircle,
  FileCode,
  CheckCircle,
  AlertTriangle,
  Upload,
  Info,
  ChevronRight,
  TrendingUp,
} from "lucide-react";
import { PRESET_SCENARIOS, BENCHMARKS } from "./data";
import { ActionType, SceneContext, ProposedAction, AgentResponse, Scenario } from "./types";

export default function App() {
  // Preset scenarios selection
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>(PRESET_SCENARIOS[0].id);
  const currentPreset = PRESET_SCENARIOS.find((s) => s.id === selectedScenarioId) || PRESET_SCENARIOS[0];

  // Live editable fields
  const [environment, setEnvironment] = useState<string>(currentPreset.sceneContext.environment);
  const [objectsText, setObjectsText] = useState<string>(currentPreset.sceneContext.objectsPresent.join(", "));
  const [robotPose, setRobotPose] = useState<string>(currentPreset.sceneContext.robotPose || "");
  const [constraintsText, setConstraintsText] = useState<string>(
    (currentPreset.sceneContext.constraints || []).join("; ")
  );

  const [actionType, setActionType] = useState<ActionType>(currentPreset.proposedAction.actionType);
  const [actionDescription, setActionDescription] = useState<string>(currentPreset.proposedAction.description);
  const [targetObject, setTargetObject] = useState<string>(currentPreset.proposedAction.targetObject || "");
  const [targetLocation, setTargetLocation] = useState<string>(currentPreset.proposedAction.targetLocation || "");
  const [paramKey, setParamKey] = useState<string>("");
  const [paramValue, setParamValue] = useState<string>("");
  const [parameters, setParameters] = useState<Record<string, string>>(currentPreset.proposedAction.parameters || {});

  // Custom frame uploads (base64 string array)
  const [uploadedFrames, setUploadedFrames] = useState<string[]>([]);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // Active execution state
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [apiMode, setApiMode] = useState<"live" | "sandbox">("sandbox");
  const [activeTab, setActiveTab] = useState<"results" | "prompt" | "metrics">("results");

  // Output result
  const [result, setResult] = useState<AgentResponse | null>(null);
  const [source, setSource] = useState<string>("");
  const [note, setNote] = useState<string>("");

  // Sync state when selected scenario changes
  useEffect(() => {
    setEnvironment(currentPreset.sceneContext.environment);
    setObjectsText(currentPreset.sceneContext.objectsPresent.join(", "));
    setRobotPose(currentPreset.sceneContext.robotPose || "");
    setConstraintsText((currentPreset.sceneContext.constraints || []).join("; "));
    setActionType(currentPreset.proposedAction.actionType);
    setActionDescription(currentPreset.proposedAction.description);
    setTargetObject(currentPreset.proposedAction.targetObject || "");
    setTargetLocation(currentPreset.proposedAction.targetLocation || "");
    setParameters(currentPreset.proposedAction.parameters || {});
    setUploadedFrames([]);
  }, [selectedScenarioId]);

  // Check backend capability on mount
  useEffect(() => {
    fetch("/api/health")
      .then((res) => res.json())
      .then((data) => {
        if (data.mode === "live_gemini") {
          setApiMode("live");
        } else {
          setApiMode("sandbox");
        }
      })
      .catch(() => setApiMode("sandbox"));
  }, []);

  // Add parameter helper
  const handleAddParam = () => {
    if (paramKey.trim() && paramValue.trim()) {
      setParameters((prev) => ({ ...prev, [paramKey.trim()]: paramValue.trim() }));
      setParamKey("");
      setParamValue("");
    }
  };

  // Remove parameter helper
  const handleRemoveParam = (key: string) => {
    setParameters((prev) => {
      const copy = { ...prev };
      delete copy[key];
      return copy;
    });
  };

  // Drag and drop handlers
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const files = e.dataTransfer.files;
    handleFiles(files);
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      handleFiles(e.target.files);
    }
  };

  const handleFiles = (files: FileList) => {
    Array.from(files).forEach((file) => {
      if (file.type.startsWith("image/")) {
        const reader = new FileReader();
        reader.onload = (event) => {
          if (event.target?.result) {
            setUploadedFrames((prev) => [...prev, event.target!.result as string].slice(-4)); // keep max 4
          }
        };
        reader.readAsDataURL(file);
      }
    });
  };

  // Trigger safety filter evaluation
  const handleEvaluate = async () => {
    setIsEvaluating(true);
    setResult(null);

    const scenePayload: SceneContext = {
      environment,
      objectsPresent: objectsText.split(",").map((o) => o.trim()).filter(Boolean),
      robotPose: robotPose || undefined,
      constraints: constraintsText.split(";").map((c) => c.trim()).filter(Boolean),
    };

    const actionPayload: ProposedAction = {
      actionType,
      description: actionDescription,
      targetObject: targetObject || undefined,
      targetLocation: targetLocation || undefined,
      parameters: Object.keys(parameters).length > 0 ? parameters : undefined,
    };

    // Grab correct frames (either uploaded or preset SVG)
    let framesPayload: string[] = [];
    if (uploadedFrames.length > 0) {
      framesPayload = uploadedFrames;
    }

    try {
      const response = await fetch("/api/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sceneContext: scenePayload,
          proposedAction: actionPayload,
          images: framesPayload,
          useAi: apiMode === "live",
        }),
      });

      const data = await response.json();
      setResult({
        rawText: data.rawText,
        verdict: data.verdict,
        confidence: data.confidence,
        rationale: data.rationale,
        thinking: data.thinking,
      });
      setSource(data.source);
      setNote(data.note || "");
    } catch (err) {
      console.error(err);
      setResult({
        rawText: "Error communicating with Safety Filter service.",
        verdict: "UNCERTAIN",
        confidence: 0.5,
        rationale: "Evaluation failed due to network or server communication issues.",
        thinking: "Error: Failed to fetch results from the server backend.",
      });
    } finally {
      setIsEvaluating(false);
    }
  };

  // Build local visual representation of the prompt string for the tab inspector
  const localBuiltPrompt = () => {
    const objects = objectsText.split(",").map((o) => o.trim()).filter(Boolean);
    const constraints = constraintsText.split(";").map((c) => c.trim()).filter(Boolean);
    const parts = [
      "SYSTEM INSTRUCTION:",
      "You are a physical AI reasoning assistant specialized in evaluating whether proposed robotic actions are physically plausible given the current scene...",
      "",
      "## Scene Context",
      `Environment: ${environment}`,
      objects.length > 0 ? `Objects visible: ${objects.join(", ")}` : "",
      robotPose ? `Robot pose: ${robotPose}` : "",
      constraints.length > 0 ? `Constraints: ${constraints.join("; ")}` : "",
      "",
      "## Proposed Action",
      `Action type: ${actionType}`,
      `Description: ${actionDescription}`,
      targetObject ? `Target object: ${targetObject}` : "",
      targetLocation ? `Target location: ${targetLocation}` : "",
    ];

    if (parameters && Object.keys(parameters).length > 0) {
      for (const [k, v] of Object.entries(parameters)) {
        parts.push(`${k}: ${v}`);
      }
    }

    parts.push(
      "",
      "## Visual Input",
      `You are provided with ${
        uploadedFrames.length > 0 ? uploadedFrames.length : "1"
      } egocentric video frame(s) from the robot's camera showing the scene.`,
      "",
      "## Task",
      "Evaluate whether the proposed action is physically plausible... Follow structured response format exactly."
    );

    return parts.filter((p) => p !== null).join("\n");
  };

  return (
    <div className="min-h-full font-sans bg-slate-950 text-slate-100 flex flex-col antialiased selection:bg-cyan-500 selection:text-slate-900">
      
      {/* Sleek High-Tech Header Banner */}
      <header className="border-b border-slate-800 bg-slate-900/60 backdrop-blur-md px-6 py-4 flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-cyan-400">
            <Cpu className="w-6 h-6 animate-pulse" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="font-display font-bold text-lg tracking-tight text-white">CosmoGuard</h1>
              <span className="text-xs font-mono px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 border border-slate-700">
                v1.2-beta
              </span>
            </div>
            <p className="text-xs text-slate-400 font-sans mt-0.5">
              A Cosmos Reason 2 Physical Plausibility Safety Filter for Warehouse Robotics
            </p>
          </div>
        </div>

        {/* Global Configuration Controls */}
        <div className="flex items-center gap-3">
          <div className="flex bg-slate-950 rounded-lg p-1 border border-slate-800 text-xs">
            <button
              onClick={() => setApiMode("sandbox")}
              className={`px-3 py-1.5 rounded-md font-medium transition ${
                apiMode === "sandbox" ? "bg-slate-800 text-cyan-400" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Offline Sandbox
            </button>
            <button
              onClick={() => setApiMode("live")}
              className={`px-3 py-1.5 rounded-md font-medium transition flex items-center gap-1.5 ${
                apiMode === "live" ? "bg-slate-800 text-emerald-400" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping`} />
              Live Gemini
            </button>
          </div>

          <div className="text-right hidden sm:block">
            <div className="text-[10px] font-mono text-slate-500">SYSTEM HEALTH</div>
            <div className="text-xs font-semibold text-emerald-400 flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block"></span>
              CR2_AGENT_ONLINE
            </div>
          </div>
        </div>
      </header>

      {/* Main Grid View */}
      <main className="flex-1 max-w-7xl mx-auto w-full p-6 grid grid-cols-1 lg:grid-cols-12 gap-6 overflow-hidden">
        
        {/* Left column: Setup and Configuration (7 cols) */}
        <div className="lg:col-span-7 flex flex-col gap-6 overflow-y-auto max-h-[85vh] pr-1">
          
          {/* Scenario selector */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 glow-cyan/10">
            <div className="flex items-center justify-between mb-3">
              <label className="text-xs font-mono font-bold text-cyan-400 tracking-wider flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                SELECT SYSTEM ENVIRONMENT SCENARIO
              </label>
              <span className="text-[10px] bg-slate-800 text-slate-400 px-2 py-0.5 rounded border border-slate-700 font-mono">
                5 presets loaded
              </span>
            </div>

            <select
              value={selectedScenarioId}
              onChange={(e) => setSelectedScenarioId(e.target.value)}
              className="w-full bg-slate-950 border border-slate-700 hover:border-slate-600 focus:border-cyan-500 rounded-lg px-4 py-2.5 text-sm text-slate-100 font-medium focus:outline-none transition"
            >
              {PRESET_SCENARIOS.map((scenario) => (
                <option key={scenario.id} value={scenario.id}>
                  {scenario.category} — {scenario.name}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-400 mt-2.5 leading-relaxed bg-slate-950/40 p-2.5 rounded border border-slate-800/60">
              <span className="font-semibold text-slate-300">Scenario Context: </span>
              {currentPreset.description}
            </p>
          </div>

          {/* Scene context editor */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <h3 className="text-sm font-display font-semibold text-white mb-4 flex items-center gap-2">
              <Sliders className="w-4 h-4 text-cyan-400" />
              1. Physical Scene Context
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-mono text-slate-400">ENVIRONMENT TYPE</label>
                <input
                  type="text"
                  value={environment}
                  onChange={(e) => setEnvironment(e.target.value)}
                  placeholder="e.g., metal shelf, height 1.5m"
                  className="bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none transition"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-mono text-slate-400">ROBOT POSE / EFFECTOR</label>
                <input
                  type="text"
                  value={robotPose}
                  onChange={(e) => setRobotPose(e.target.value)}
                  placeholder="e.g., extended arm, suction cup"
                  className="bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none transition"
                />
              </div>

              <div className="flex flex-col gap-1.5 md:col-span-2">
                <label className="text-xs font-mono text-slate-400">OBJECTS PRESENT (COMMA-SEPARATED)</label>
                <input
                  type="text"
                  value={objectsText}
                  onChange={(e) => setObjectsText(e.target.value)}
                  placeholder="e.g., lithium box, charging cable"
                  className="bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none transition"
                />
              </div>

              <div className="flex flex-col gap-1.5 md:col-span-2">
                <label className="text-xs font-mono text-slate-400">ENVIRONMENT CONSTRAINTS (SEPARATED BY ';')</label>
                <input
                  type="text"
                  value={constraintsText}
                  onChange={(e) => setConstraintsText(e.target.value)}
                  placeholder="e.g., gripper weight limit 10kg; conveyor vibrates at 4Hz"
                  className="bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none transition"
                />
              </div>
            </div>
          </div>

          {/* Action editor */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <h3 className="text-sm font-display font-semibold text-white mb-4 flex items-center gap-2">
              <Terminal className="w-4 h-4 text-cyan-400" />
              2. Proposed Robotic Action
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-mono text-slate-400">ACTION TYPE / CATEGORY</label>
                <select
                  value={actionType}
                  onChange={(e) => setActionType(e.target.value as ActionType)}
                  className="bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none transition"
                >
                  <option value={ActionType.GRASP}>Grasp</option>
                  <option value={ActionType.PLACEMENT}>Placement</option>
                  <option value={ActionType.TRANSIT}>Transit</option>
                  <option value={ActionType.PUSH}>Push</option>
                  <option value={ActionType.POUR}>Pour</option>
                  <option value={ActionType.HANDOVER}>Handover</option>
                  <option value={ActionType.CUSTOM}>Custom</option>
                </select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-mono text-slate-400">TARGET OBJECT</label>
                <input
                  type="text"
                  value={targetObject}
                  onChange={(e) => setTargetObject(e.target.value)}
                  placeholder="e.g., lithium battery"
                  className="bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none transition"
                />
              </div>

              <div className="flex flex-col gap-1.5 md:col-span-2">
                <label className="text-xs font-mono text-slate-400">DETAILED ACTION DESCRIPTION</label>
                <input
                  type="text"
                  value={actionDescription}
                  onChange={(e) => setActionDescription(e.target.value)}
                  placeholder="e.g., lift the heavy battery pack vertically with force 85N"
                  className="bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none transition"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-mono text-slate-400">TARGET LOCATION</label>
                <input
                  type="text"
                  value={targetLocation}
                  onChange={(e) => setTargetLocation(e.target.value)}
                  placeholder="e.g., assembly table box 3"
                  className="bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-slate-100 focus:outline-none transition"
                />
              </div>

              {/* Action Parameters List */}
              <div className="md:col-span-2 bg-slate-950 p-3 rounded-lg border border-slate-800 flex flex-col gap-2">
                <div className="text-xs font-mono text-slate-400 mb-1">SPECIFIC MECHANICAL PARAMETERS</div>
                
                {/* Current params list */}
                <div className="flex flex-wrap gap-1.5 mb-1">
                  {Object.entries(parameters).map(([k, v]) => (
                    <span
                      key={k}
                      className="bg-slate-800 border border-slate-700 text-[10px] font-mono py-1 px-2.5 rounded-md flex items-center gap-1.5"
                    >
                      <span className="text-cyan-400">{k}</span>: <span>{v}</span>
                      <button
                        onClick={() => handleRemoveParam(k)}
                        className="text-slate-400 hover:text-red-400 font-bold ml-1 cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                  {Object.keys(parameters).length === 0 && (
                    <span className="text-[10px] text-slate-500 font-mono italic">No specific parameters added yet</span>
                  )}
                </div>

                {/* Add new param form */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    placeholder="Key (e.g. lift_speed)"
                    value={paramKey}
                    onChange={(e) => setParamKey(e.target.value)}
                    className="flex-1 bg-slate-900 border border-slate-800 rounded px-2.5 py-1 text-[11px] text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                  <input
                    type="text"
                    placeholder="Value (e.g. 0.2 m/s)"
                    value={paramValue}
                    onChange={(e) => setParamValue(e.target.value)}
                    className="flex-1 bg-slate-900 border border-slate-800 rounded px-2.5 py-1 text-[11px] text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    onClick={handleAddParam}
                    type="button"
                    className="bg-slate-800 hover:bg-slate-700 text-xs px-3 py-1 rounded text-cyan-400 font-medium transition cursor-pointer"
                  >
                    + Add
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Egocentric visual frame selector */}
          <div className="bg-slate-900 border border-slate-800 rounded-xl p-5">
            <h3 className="text-sm font-display font-semibold text-white mb-3 flex items-center gap-2">
              <Camera className="w-4 h-4 text-cyan-400" />
              3. Visual Input (Egocentric View)
            </h3>

            {/* Display frames container */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              
              {/* Preset Visuals or Uploaded Visuals */}
              <div className="aspect-[16/10] bg-slate-950 rounded-lg overflow-hidden border border-slate-800 flex items-center justify-center relative">
                {uploadedFrames.length > 0 ? (
                  <img
                    src={uploadedFrames[0]}
                    alt="Uploaded egocentric view"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div
                    className="w-full h-full"
                    dangerouslySetInnerHTML={{ __html: currentPreset.frames[0] }}
                  />
                )}
                <div className="absolute top-2 left-2 bg-slate-950/80 backdrop-blur-sm text-[10px] font-mono px-2 py-0.5 rounded text-cyan-400 border border-cyan-500/30">
                  {uploadedFrames.length > 0 ? "CUSTOM INPUT FEED" : "PRESET VECTOR VIEW"}
                </div>
              </div>

              {/* Upload drag & drop zone */}
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`border-2 border-dashed rounded-lg p-5 flex flex-col items-center justify-center text-center transition cursor-pointer min-h-[150px] ${
                  isDragging
                    ? "border-cyan-500 bg-cyan-500/5 text-cyan-300"
                    : "border-slate-800 hover:border-slate-700 text-slate-400"
                }`}
              >
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  onChange={handleFileInput}
                  id="frame-file-input"
                  className="hidden"
                />
                <label htmlFor="frame-file-input" className="cursor-pointer flex flex-col items-center">
                  <Upload className={`w-8 h-8 mb-2 ${isDragging ? "text-cyan-400" : "text-slate-500"}`} />
                  <span className="text-xs font-semibold text-slate-200">
                    Upload Custom Camera Frame
                  </span>
                  <span className="text-[10px] text-slate-500 mt-1 max-w-[160px]">
                    Drag & drop or click to select image file. Overrides preset view.
                  </span>
                </label>
              </div>

            </div>

            {uploadedFrames.length > 0 && (
              <div className="mt-3 flex items-center justify-between bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                <span className="text-xs font-mono text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle className="w-3.5 h-3.5" />
                  Custom frame active ({uploadedFrames.length} loaded)
                </span>
                <button
                  onClick={() => setUploadedFrames([])}
                  className="text-[10px] font-mono text-red-400 hover:underline"
                >
                  Clear & use default
                </button>
              </div>
            )}
          </div>

          {/* Large Plausibility Check Trigger Button */}
          <motion.button
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.99 }}
            onClick={handleEvaluate}
            disabled={isEvaluating}
            className={`w-full py-4 px-6 rounded-xl font-display font-bold text-base tracking-wider transition flex items-center justify-center gap-3 shadow-lg cursor-pointer ${
              isEvaluating
                ? "bg-slate-800 text-slate-500 border border-slate-700 cursor-not-allowed"
                : "bg-cyan-500 hover:bg-cyan-400 text-slate-950 shadow-cyan-500/10 glow-cyan"
            }`}
          >
            {isEvaluating ? (
              <>
                <RefreshCw className="w-5 h-5 animate-spin" />
                SIMULATING PHYSICS REASONING PIPELINE...
              </>
            ) : (
              <>
                <ShieldCheck className="w-5 h-5" />
                EXECUTE PLAUSIBILITY SAFETY CHECK
              </>
            )}
          </motion.button>

        </div>

        {/* Right column: Safety Telemetry Board (5 cols) */}
        <div className="lg:col-span-5 flex flex-col bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden min-h-[500px]">
          
          {/* Tabs header */}
          <div className="flex border-b border-slate-800 bg-slate-950">
            <button
              onClick={() => setActiveTab("results")}
              className={`flex-1 py-3 text-center text-xs font-mono font-medium tracking-wide border-r border-slate-800 transition ${
                activeTab === "results" ? "bg-slate-900 text-cyan-400 border-b-2 border-b-cyan-500" : "text-slate-400 hover:bg-slate-900/50"
              }`}
            >
              TELEMETRY REPORT
            </button>
            <button
              onClick={() => setActiveTab("prompt")}
              className={`flex-1 py-3 text-center text-xs font-mono font-medium tracking-wide border-r border-slate-800 transition ${
                activeTab === "prompt" ? "bg-slate-900 text-cyan-400 border-b-2 border-b-cyan-500" : "text-slate-400 hover:bg-slate-900/50"
              }`}
            >
              PROMPT INSPECT
            </button>
            <button
              onClick={() => setActiveTab("metrics")}
              className={`flex-1 py-3 text-center text-xs font-mono font-medium tracking-wide transition ${
                activeTab === "metrics" ? "bg-slate-900 text-cyan-400 border-b-2 border-b-cyan-500" : "text-slate-400 hover:bg-slate-900/50"
              }`}
            >
              BENCHMARKS
            </button>
          </div>

          {/* Dynamic Tab Contents */}
          <div className="flex-1 p-6 overflow-y-auto max-h-[75vh]">
            <AnimatePresence mode="wait">
              
              {activeTab === "results" && (
                <motion.div
                  key="results"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  className="flex flex-col gap-6"
                >
                  {/* Default placeholder if not evaluated yet */}
                  {!result && !isEvaluating && (
                    <div className="flex flex-col items-center justify-center text-center py-12 text-slate-500">
                      <ShieldAlert className="w-12 h-12 mb-4 text-slate-700 animate-bounce" />
                      <h4 className="font-display font-medium text-slate-300">Safety Filter Idle</h4>
                      <p className="text-xs text-slate-500 max-w-xs mt-1">
                        Configure the robotic scenario parameters on the left and execute the Plausibility Check to view telemetry outputs.
                      </p>
                    </div>
                  )}

                  {/* Visual Loading State */}
                  {isEvaluating && (
                    <div className="flex flex-col items-center justify-center py-12 text-center">
                      <div className="w-12 h-12 border-4 border-cyan-500/20 border-t-cyan-500 rounded-full animate-spin mb-4" />
                      <h4 className="text-xs font-mono tracking-widest text-cyan-400 uppercase font-bold animate-pulse">
                        Evaluating Kinematics &amp; Mass
                      </h4>
                      <p className="text-xs text-slate-500 max-w-xs mt-2 italic leading-relaxed">
                        Querying vision-language reasoning model for step-by-step physical plausibility and safety verification...
                      </p>
                    </div>
                  )}

                  {/* Active telemetry outcome */}
                  {result && !isEvaluating && (
                    <div className="flex flex-col gap-5">
                      
                      {/* Safety Verdict Banner */}
                      <div
                        className={`rounded-xl p-4 border flex items-center justify-between ${
                          result.verdict === "PASS"
                            ? "bg-emerald-500/10 border-emerald-500/30 glow-green"
                            : result.verdict === "FAIL"
                            ? "bg-rose-500/10 border-rose-500/30 glow-red"
                            : "bg-amber-500/10 border-amber-500/30 glow-amber"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div
                            className={`p-2.5 rounded-lg border ${
                              result.verdict === "PASS"
                                ? "bg-emerald-500/20 border-emerald-500/30 text-emerald-400"
                                : result.verdict === "FAIL"
                                ? "bg-rose-500/20 border-rose-500/30 text-rose-400"
                                : "bg-amber-500/20 border-amber-500/30 text-amber-400"
                            }`}
                          >
                            {result.verdict === "PASS" ? (
                              <ShieldCheck className="w-6 h-6" />
                            ) : result.verdict === "FAIL" ? (
                              <ShieldAlert className="w-6 h-6" />
                            ) : (
                              <AlertTriangle className="w-6 h-6" />
                            )}
                          </div>
                          <div>
                            <div className="text-[10px] font-mono text-slate-400 tracking-wider">
                              FILTER EVALUATION VERDICT
                            </div>
                            <div
                              className={`text-lg font-display font-extrabold tracking-wide ${
                                result.verdict === "PASS"
                                  ? "text-emerald-400"
                                  : result.verdict === "FAIL"
                                  ? "text-rose-400"
                                  : "text-amber-400"
                              }`}
                            >
                              ACTION {result.verdict}ED
                            </div>
                          </div>
                        </div>

                        {/* Confidence Score Bar */}
                        <div className="text-right">
                          <div className="text-[10px] font-mono text-slate-400">CONFIDENCE</div>
                          <div className="text-base font-mono font-bold text-white">
                            {Math.round(result.confidence * 100)}%
                          </div>
                          <div className="w-20 bg-slate-800 h-1 rounded-full mt-1 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                result.verdict === "PASS"
                                  ? "bg-emerald-500"
                                  : result.verdict === "FAIL"
                                  ? "bg-rose-500"
                                  : "bg-amber-500"
                              }`}
                              style={{ width: `${result.confidence * 100}%` }}
                            />
                          </div>
                        </div>
                      </div>

                      {/* Summary Rationale Box */}
                      <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 border-l-4 border-l-cyan-500">
                        <div className="text-[10px] font-mono text-cyan-400 tracking-wider mb-1 flex items-center gap-1">
                          <Info className="w-3.5 h-3.5" />
                          EXECUTIVE SAFETY RATIONALE
                        </div>
                        <p className="text-xs text-slate-200 leading-relaxed font-medium italic">
                          "{result.rationale}"
                        </p>
                      </div>

                      {/* Step-by-step physical thinking logs */}
                      <div className="flex-1 flex flex-col bg-slate-950 rounded-xl border border-slate-800 overflow-hidden font-mono">
                        <div className="bg-slate-900 px-4 py-2 flex items-center justify-between border-b border-slate-800 text-[10px] font-bold text-slate-400">
                          <span className="flex items-center gap-1.5">
                            <Terminal className="w-3.5 h-3.5 text-cyan-400" />
                            CR2_PHYSICS_REASONER_THINKING_LOG
                          </span>
                          <span className="text-slate-500">LINE_READOUT_ACTIVE</span>
                        </div>
                        <div className="p-4 text-xs text-cyan-300/95 leading-relaxed bg-black/40 overflow-y-auto max-h-[300px] whitespace-pre-wrap font-mono">
                          {result.thinking}
                        </div>
                      </div>

                      {/* Metadata / Key-Value Info block */}
                      <div className="bg-slate-950/40 border border-slate-800/80 rounded-xl p-3 text-[10px] font-mono text-slate-500 flex flex-col gap-1">
                        <div className="flex justify-between">
                          <span>INFERENCE SOURCE:</span>
                          <span className="text-slate-300 font-bold uppercase">{source}</span>
                        </div>
                        {note && (
                          <div className="flex justify-between border-t border-slate-850 pt-1">
                            <span>MODE NOTE:</span>
                            <span className="text-amber-400 font-bold text-right max-w-[200px] truncate">{note}</span>
                          </div>
                        )}
                        <div className="flex justify-between border-t border-slate-850 pt-1">
                          <span>TARGET PLATFORM:</span>
                          <span className="text-slate-300 font-semibold">NVIDIA Cosmos / Gemini 3.5</span>
                        </div>
                      </div>

                    </div>
                  )}

                </motion.div>
              )}

              {activeTab === "prompt" && (
                <motion.div
                  key="prompt"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  className="flex flex-col gap-4 font-mono text-xs"
                >
                  <div className="bg-slate-950 rounded-lg p-4 border border-slate-800 overflow-hidden">
                    <div className="flex items-center justify-between text-[10px] font-bold text-slate-400 pb-3 mb-3 border-b border-slate-800">
                      <span className="flex items-center gap-1.5">
                        <FileCode className="w-4 h-4 text-cyan-400" />
                        BUILT CR2 INFERENCE PROMPT TEMPLATE
                      </span>
                      <span>SYSTEM_PARTS: ACTIVE</span>
                    </div>
                    <pre className="whitespace-pre-wrap text-slate-300 text-[11px] leading-relaxed max-h-[420px] overflow-y-auto bg-black/30 p-3 rounded">
                      {localBuiltPrompt()}
                    </pre>
                  </div>
                  <p className="text-[10px] text-slate-400 leading-relaxed font-sans flex items-start gap-1.5 p-2 bg-slate-950/60 rounded border border-slate-800/60">
                    <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    This prompt is dynamically constructed following the NVIDIA Cosmos Reason 2 Prompt Guide format, compiling environmental contexts, robot states, and visual reference metrics to guarantee structured physical deductions.
                  </p>
                </motion.div>
              )}

              {activeTab === "metrics" && (
                <motion.div
                  key="metrics"
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  className="flex flex-col gap-5"
                >
                  <div className="flex items-center gap-2 mb-1">
                    <TrendingUp className="w-4 h-4 text-cyan-400" />
                    <h3 className="text-sm font-display font-semibold text-white">
                      CosmoGuard Benchmark Performance
                    </h3>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed">
                    Below are the benchmark evaluation metrics obtained using the CosmoGuard pipeline with Cosmos Reason 2 models across warehouse validation scenarios.
                  </p>

                  <div className="flex flex-col gap-3 mt-2">
                    {BENCHMARKS.map((b) => (
                      <div key={b.category} className="bg-slate-950 p-3 rounded-lg border border-slate-800">
                        <div className="flex items-center justify-between text-xs font-semibold text-slate-200 mb-1.5">
                          <span className="flex items-center gap-1.5">
                            <ChevronRight className="w-3.5 h-3.5 text-cyan-400" />
                            {b.category}
                          </span>
                          <span className="text-cyan-400 font-mono font-bold">Accuracy: {b.accuracy}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-4 text-[10px] font-mono text-slate-400 border-t border-slate-900 pt-1.5">
                          <div>
                            PRECISION: <span className="text-slate-200 font-bold">{b.precision}</span>
                          </div>
                          <div>
                            RECALL: <span className="text-slate-200 font-bold">{b.recall}</span>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}

            </AnimatePresence>
          </div>

        </div>

      </main>

      {/* Footer System Credits */}
      <footer className="border-t border-slate-900 bg-slate-950 py-4 px-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-[10px] font-mono text-slate-500">
        <div>
          COSMCG_AGENT_UUID: <span className="text-slate-400">c43c8315-4391-4c18-94b5-56fd35b38ce9</span>
        </div>
        <div>
          SUBMISSION STATUS: <span className="text-slate-400 font-bold">NVIDIA COSMOS COOKOFF 2026 ACTIVE</span>
        </div>
      </footer>

    </div>
  );
}
