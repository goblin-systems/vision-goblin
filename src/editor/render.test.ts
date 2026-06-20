import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderCanvas } from "./render";
import { makeNewDocument } from "./actions/documentActions";
import { createPathLayer, createTextLayer } from "./documents";
import { appendAnchorToPath, createEmptyPathData } from "./pathEditor";

describe("render text-layout chrome", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("draws corner and side handles for text-layout transforms", () => {
    const doc = makeNewDocument("Doc", 320, 240, 100, "transparent");
    const editorCanvas = document.createElement("canvas");
    const textLayer = createTextLayer("Headline", 40, 30, { text: "Resize me", boxWidth: 140, boxHeight: 80 });
    doc.layers.push(textLayer);
    doc.activeLayerId = textLayer.id;

    vi.spyOn(editorCanvas, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 320,
      height: 240,
      right: 320,
      bottom: 240,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const ctx = editorCanvas.getContext("2d")!;
    const rectMock = vi.mocked(ctx.rect);
    rectMock.mockClear();

    renderCanvas({
      editorCanvas,
      getEditorContext: () => ctx,
      doc,
      activeTool: "text",
      activeLayer: textLayer,
      transformIntent: "text-layout",
    });

    const handleRects = rectMock.mock.calls.filter(([x, y, width, height]) => width === 10 && height === 10 && Number.isFinite(x) && Number.isFinite(y));
    expect(handleRects).toHaveLength(8);
  });

  it("draws relight overlay lights and direction handles", () => {
    const doc = makeNewDocument("Doc", 320, 240, 100, "transparent");
    const editorCanvas = document.createElement("canvas");

    vi.spyOn(editorCanvas, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 320,
      height: 240,
      right: 320,
      bottom: 240,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const ctx = editorCanvas.getContext("2d")!;
    const arcMock = vi.mocked(ctx.arc);
    arcMock.mockClear();

    renderCanvas({
      editorCanvas,
      getEditorContext: () => ctx,
      doc,
      relightOverlay: {
        lights: [{
          id: "light-1",
          x: 120,
          y: 60,
          color: "#ffeeaa",
          intensity: 75,
          direction: { x: -0.5, y: 0.5 },
          selected: true,
        }],
        activeHandle: "direction",
      },
    });

    expect(arcMock.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it("draws pen path editing overlay anchors", () => {
    const doc = makeNewDocument("Doc", 320, 240, 100, "transparent");
    const editorCanvas = document.createElement("canvas");
    let pathData = createEmptyPathData();
    pathData = appendAnchorToPath(pathData, { x: 40, y: 40 }).pathData;
    pathData = appendAnchorToPath(pathData, { x: 160, y: 120 }).pathData;
    const pathLayer = createPathLayer("Path 1", pathData, { fill: null, stroke: { color: "#ffffff", width: 2 } });
    doc.layers.push(pathLayer);
    doc.activeLayerId = pathLayer.id;

    vi.spyOn(editorCanvas, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 320,
      height: 240,
      right: 320,
      bottom: 240,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const ctx = editorCanvas.getContext("2d")!;
    const arcMock = vi.mocked(ctx.arc);
    arcMock.mockClear();

    renderCanvas({
      editorCanvas,
      getEditorContext: () => ctx,
      doc,
      activeTool: "pen",
      activeLayer: pathLayer,
      pathOverlay: {
        layer: pathLayer,
        selectedPoint: { subPathIndex: 0, anchorIndex: 0, kind: "anchor" },
        hoveredHit: null,
        openPath: true,
      },
    });

    expect(arcMock.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it("renders clipping inspector section without affecting canvas render", () => {
    const doc = makeNewDocument("Doc", 320, 240, 100, "transparent");
    const editorCanvas = document.createElement("canvas");
    const textLayer = createTextLayer("Headline", 40, 30, { text: "Clip me" });
    textLayer.clippingPath = createEmptyPathData();
    doc.layers.push(textLayer);
    doc.activeLayerId = textLayer.id;

    vi.spyOn(editorCanvas, "getBoundingClientRect").mockReturnValue({
      left: 0,
      top: 0,
      width: 320,
      height: 240,
      right: 320,
      bottom: 240,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    } as DOMRect);

    const ctx = editorCanvas.getContext("2d")!;

    expect(() => renderCanvas({
      editorCanvas,
      getEditorContext: () => ctx,
      doc,
      activeTool: "move",
      activeLayer: textLayer,
    })).not.toThrow();
  });
});
