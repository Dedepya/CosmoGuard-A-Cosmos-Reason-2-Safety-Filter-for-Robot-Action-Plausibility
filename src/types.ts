export enum ActionType {
  GRASP = "grasp",
  PLACEMENT = "placement",
  TRANSIT = "transit",
  PUSH = "push",
  POUR = "pour",
  HANDOVER = "handover",
  CUSTOM = "custom"
}

export interface SceneContext {
  environment: string;
  objectsPresent: string[];
  robotPose?: string;
  constraints?: string[];
}

export interface ProposedAction {
  actionType: ActionType;
  description: string;
  targetObject?: string;
  targetLocation?: string;
  parameters?: Record<string, string>;
}

export interface AgentResponse {
  rawText: string;
  verdict: "PASS" | "FAIL" | "UNCERTAIN";
  confidence: number;
  rationale: string;
  thinking: string;
  tokensUsed?: number;
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  category: string;
  sceneContext: SceneContext;
  proposedAction: ProposedAction;
  frames: string[]; // List of base64 data, image URLs, or preloaded identifiers
}

export interface Benchmark {
  category: string;
  accuracy: string;
  precision: string;
  recall: string;
}
