import { maskBoundingRect } from "../../../editor/selection";
import type { AiInputScope } from "../types";
import type { RelightLight, RelightRequestContext } from "./types";

export function buildRelightPrompt(options: { prompt: string; lights: RelightLight[]; useFullTargetFallback?: boolean }): string {
  const basePrompt = options.prompt.trim() || (options.useFullTargetFallback
    ? "Relight the image naturally."
    : "Relight the selected target naturally.");
  const primaryLight = options.lights[0];
  const intensityCopy = primaryLight
    ? `Primary light intensity: ${Math.round(primaryLight.intensity)}%.`
    : "";
  const targetingCopy = options.useFullTargetFallback
    ? "Change only the perceived lighting across the full target image without introducing new objects or scene elements."
    : "Change only the perceived lighting inside the selected target region, keeping all pixels outside the mask unchanged and without introducing new objects or scene elements.";
  return `${basePrompt} Preserve the original subject identity, geometry, textures, and composition. ${targetingCopy} Use the structured relight context to guide highlight placement, shadow shaping, falloff, and colour temperature. ${intensityCopy}`.trim();
}

export function buildRelightRequestContext(args: {
  inputScope: AiInputScope;
  mask: HTMLCanvasElement;
  lights: RelightLight[];
}): RelightRequestContext {
  const bounds = maskBoundingRect(args.mask);
  if (!bounds) {
    throw new Error("Relight mask must not be empty.");
  }

  return {
    mode: "relight",
    version: "1",
    inputScope: args.inputScope,
    subjectBounds: bounds,
    lights: args.lights.map((light) => ({
      id: light.id,
      x: round(light.x),
      y: round(light.y),
      color: light.color,
      intensity: round(light.intensity),
      ...(light.direction
        ? {
            direction: {
              x: round(light.direction.x),
              y: round(light.direction.y),
            },
          }
        : {}),
    })),
  };
}

export function serializeRelightRequestContext(context: RelightRequestContext): string {
  return JSON.stringify(context);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
