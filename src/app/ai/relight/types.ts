import type { AiInputScope } from "../types";

export type RelightLightHandle = "position" | "direction";

export interface RelightDirectionVector {
  x: number;
  y: number;
}

export interface RelightLight {
  id: string;
  x: number;
  y: number;
  color: string;
  intensity: number;
  direction: RelightDirectionVector | null;
}

export interface RelightRequestContextLight {
  id: string;
  x: number;
  y: number;
  color: string;
  intensity: number;
  direction?: RelightDirectionVector;
}

export interface RelightRequestContext {
  mode: "relight";
  version: "1";
  inputScope: AiInputScope;
  subjectBounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  lights: RelightRequestContextLight[];
}

export interface RelightSessionResult {
  inputScope: AiInputScope;
  prompt: string;
  mask: HTMLCanvasElement;
  lights: RelightLight[];
}

export interface RelightOverlayLight {
  id: string;
  x: number;
  y: number;
  color: string;
  intensity: number;
  direction: RelightDirectionVector | null;
  selected: boolean;
}

export interface RelightCanvasOverlayState {
  lights: RelightOverlayLight[];
  activeHandle: RelightLightHandle | null;
}
