import { describe, expect, it, vi } from "vitest";
import { createPathAnchor, createPathData, createPoint, createSubPath } from "./path";
import { evaluateCubicBezier } from "./pathGeometry";
import { getTextOnPathLayout, renderPathLayer, renderPathLayerSnapshot, tracePathToContext } from "./pathRendering";
import type { PathLayer } from "./types";
import { installPixelCanvasMock, readPixel } from "../test/pixelCanvasMock";

function makeLayer(): PathLayer {
  return {
    id: "path-1",
    type: "path",
    name: "Path",
    canvas: document.createElement("canvas"),
    x: 0,
    y: 0,
    visible: true,
    opacity: 1,
    locked: false,
    effects: [],
    pathData: {
      path: createPathData([
        createSubPath([
          createPathAnchor(createPoint(10, 10), { outHandle: createPoint(40, 10) }),
          createPathAnchor(createPoint(90, 60), { inHandle: createPoint(60, 60) }),
          createPathAnchor(createPoint(20, 90)),
        ], true),
      ]),
      fill: { color: "#ff6600" },
      stroke: { color: "#002244", width: 6 },
      textOnPath: null,
    },
  };
}

function makeMultiSubPathLayer(): PathLayer {
  return {
    ...makeLayer(),
    pathData: {
      path: createPathData([
        createSubPath([
          createPathAnchor(createPoint(0, 0)),
          createPathAnchor(createPoint(40, 0)),
        ]),
        createSubPath([
          createPathAnchor(createPoint(0, 40)),
          createPathAnchor(createPoint(120, 40)),
        ]),
      ]),
      fill: null,
      stroke: { color: "#002244", width: 2 },
      textOnPath: null,
    },
  };
}

describe("pathRendering", () => {
  it("traces cubic path segments onto the canvas context", () => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d")!;
    const bezierSpy = vi.mocked(ctx.bezierCurveTo);
    bezierSpy.mockClear();

    tracePathToContext(ctx, makeLayer().pathData.path);

    expect(bezierSpy).toHaveBeenCalled();
  });

  it("renders path layers to a tight backing canvas", () => {
    const layer = makeLayer();

    renderPathLayer(layer);

    expect(layer.canvas.width).toBeGreaterThan(0);
    expect(layer.canvas.height).toBeGreaterThan(0);
    expect(layer.x).toBeLessThanOrEqual(10);
    expect(layer.y).toBeLessThanOrEqual(10);
    expect(layer.fillColor).toBe("#ff6600");
  });

  it("renders text along the path when text-on-path is enabled", () => {
    const layer = makeLayer();
    layer.pathData.textOnPath = {
      text: "ARC",
      fontFamily: "Georgia",
      fontSize: 32,
      color: "#123456",
      alignment: "center",
      spacing: 4,
      offset: 0,
    };
    const ctx = document.createElement("canvas").getContext("2d")!;
    const fillTextSpy = vi.mocked(ctx.fillText);
    fillTextSpy.mockClear();

    renderPathLayer(layer);

    expect(fillTextSpy).toHaveBeenCalledTimes(3);
    expect(layer.fillColor).toBe("#ff6600");
  });

  it("builds text-on-path layout from an explicitly selected subpath", () => {
    const layer = makeMultiSubPathLayer();
    layer.pathData.textOnPath = {
      text: "TEST",
      fontFamily: "Georgia",
      fontSize: 24,
      color: "#123456",
      alignment: "start",
      spacing: 0,
      offset: 0,
      subPathIndex: 0,
    };
    const ctx = document.createElement("canvas").getContext("2d")!;

    const layout = getTextOnPathLayout(ctx, layer);

    expect(layout?.subPathIndex).toBe(0);
    expect(layout?.placements.length).toBeGreaterThan(0);
    expect(layout?.placements.every((placement) => placement.y < 10)).toBe(true);
  });

  it("supports reverse path, flipped baseline, offset trimming, and baseline offset in layout", () => {
    const layer = makeMultiSubPathLayer();
    layer.pathData.textOnPath = {
      text: "AB",
      fontFamily: "Georgia",
      fontSize: 20,
      color: "#123456",
      alignment: "start",
      spacing: 0,
      offset: 0,
      subPathIndex: 1,
      reversePath: true,
      flipBaseline: true,
      baselineOffset: 10,
      trimStart: 20,
      trimEnd: 10,
    };
    const ctx = document.createElement("canvas").getContext("2d")!;

    const layout = getTextOnPathLayout(ctx, layer);

    expect(layout?.subPathIndex).toBe(1);
    expect(layout?.trimmedStart).toBe(20);
    expect(layout?.trimmedEnd).toBe(110);
    expect(layout?.placements.length).toBe(2);
    expect(layout?.placements[0]?.x).toBeGreaterThan(layout?.placements[1]?.x ?? 0);
    expect(layout?.placements.every((placement) => placement.y > 40)).toBe(true);
    expect(layout?.placements.every((placement) => Math.abs(Math.sin(placement.angle)) < 0.2 && Math.cos(placement.angle) > 0.8)).toBe(true);
  });

  it("expands text bounds when baseline offset moves text away from the path", () => {
    const layer = makeMultiSubPathLayer();
    layer.pathData.textOnPath = {
      text: "AAA",
      fontFamily: "Georgia",
      fontSize: 20,
      color: "#123456",
      alignment: "start",
      spacing: 0,
      offset: 0,
      subPathIndex: 1,
      baselineOffset: 20,
    };

    renderPathLayer(layer);

    expect(layer.y).toBeLessThan(40);
    expect(layer.canvas.height).toBeGreaterThan(2);
  });

  it("sizes the backing canvas to cover bent cubic extrema", () => {
    const layer = makeLayer();
    layer.pathData.path = createPathData([
      createSubPath([
        createPathAnchor(createPoint(60, 160), { outHandle: createPoint(180, -220) }),
        createPathAnchor(createPoint(320, 80), { inHandle: createPoint(240, 440) }),
      ]),
    ]);
    layer.pathData.fill = { color: "#0f766e" };
    layer.pathData.stroke = { color: "#022c22", width: 12 };

    renderPathLayer(layer);

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    const segment = {
      start: createPoint(60, 160),
      control1: createPoint(180, -220),
      control2: createPoint(240, 440),
      end: createPoint(320, 80),
    };
    for (let index = 0; index <= 2000; index += 1) {
      const point = evaluateCubicBezier(segment, index / 2000);
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }

    const padding = (layer.pathData.stroke?.width ?? 0) / 2;
    expect(layer.x).toBeLessThanOrEqual(Math.floor(minX - padding));
    expect(layer.y).toBeLessThanOrEqual(Math.floor(minY - padding));
    expect(layer.x + layer.canvas.width).toBeGreaterThanOrEqual(Math.ceil(maxX + padding));
    expect(layer.y + layer.canvas.height).toBeGreaterThanOrEqual(Math.ceil(maxY + padding));
  });

  it("keeps path bounds stable when rendering at higher resolution", () => {
    const layer = makeLayer();

    const base = renderPathLayerSnapshot(layer, 1);
    const scaled = renderPathLayerSnapshot(layer, 4);

    expect(scaled.left).toBe(base.left);
    expect(scaled.top).toBe(base.top);
    expect(scaled.canvas.width).toBe(base.canvas.width * 4);
    expect(scaled.canvas.height).toBe(base.canvas.height * 4);
  });

  it("renders subtract subpaths as holes in fills while strokes still render", () => {
    installPixelCanvasMock();
    const layer = makeLayer();
    layer.pathData.path = createPathData([
      createSubPath([
        createPathAnchor(createPoint(5, 5)),
        createPathAnchor(createPoint(45, 5)),
        createPathAnchor(createPoint(45, 45)),
        createPathAnchor(createPoint(5, 45)),
      ], true, "add"),
      createSubPath([
        createPathAnchor(createPoint(15, 15)),
        createPathAnchor(createPoint(35, 15)),
        createPathAnchor(createPoint(35, 35)),
        createPathAnchor(createPoint(15, 35)),
      ], true, "subtract"),
    ]);
    layer.pathData.fill = { color: "#ff0000" };
    layer.pathData.stroke = { color: "#00ff00", width: 2 };

    renderPathLayer(layer);

    expect(readPixel(layer.canvas, 6, 6).a).toBeGreaterThan(0);
    expect(readPixel(layer.canvas, 20, 20).g).toBeGreaterThan(0);
  });
});
