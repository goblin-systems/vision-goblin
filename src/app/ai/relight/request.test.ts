import { describe, expect, it } from "vitest";
import { installPixelCanvasMock, setPixel } from "../../../test/pixelCanvasMock";
import { buildRelightPrompt, buildRelightRequestContext, serializeRelightRequestContext } from "./request";

installPixelCanvasMock();

function makeMask(): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 120;
  canvas.height = 80;
  setPixel(canvas, 20, 10, { r: 255, g: 255, b: 255, a: 255 });
  setPixel(canvas, 50, 30, { r: 255, g: 255, b: 255, a: 255 });
  return canvas;
}

describe("relight request helpers", () => {
  it("builds structured relight context from mask bounds and lights", () => {
    const context = buildRelightRequestContext({
      inputScope: "selected-layers",
      mask: makeMask(),
      lights: [{
        id: "l1",
        x: 88.12345,
        y: 12.98765,
        color: "#ffeeaa",
        intensity: 74.4,
        direction: { x: -0.33333, y: 0.66666 },
      }],
    });

    expect(context).toEqual({
      mode: "relight",
      version: "1",
      inputScope: "selected-layers",
      subjectBounds: { x: 20, y: 10, width: 31, height: 21 },
      lights: [{
        id: "l1",
        x: 88.123,
        y: 12.988,
        color: "#ffeeaa",
        intensity: 74.4,
        direction: { x: -0.333, y: 0.667 },
      }],
    });
  });

  it("serializes relight context as JSON", () => {
    const json = serializeRelightRequestContext({
      mode: "relight",
      version: "1",
      inputScope: "visible-content",
      subjectBounds: { x: 1, y: 2, width: 3, height: 4 },
      lights: [],
    });

    expect(JSON.parse(json)).toMatchObject({ mode: "relight", version: "1" });
  });

  it("builds a relight prompt that preserves scene structure", () => {
    const prompt = buildRelightPrompt({
      prompt: "Make the portrait feel warmer and brighter from camera left.",
      lights: [{ id: "l1", x: 10, y: 10, color: "#fff0c2", intensity: 80, direction: null }],
    });

    expect(prompt).toContain("Make the portrait feel warmer and brighter from camera left.");
    expect(prompt).toContain("Preserve the original subject identity, geometry, textures, and composition");
    expect(prompt).toContain("Primary light intensity: 80%.");
  });

  it("builds a full-target relight prompt when the mask falls back to the full image", () => {
    const prompt = buildRelightPrompt({
      prompt: "",
      lights: [],
      useFullTargetFallback: true,
    });

    expect(prompt).toContain("Relight the image naturally.");
    expect(prompt).toContain("across the full target image");
    expect(prompt).not.toContain("outside the mask unchanged");
  });
});
