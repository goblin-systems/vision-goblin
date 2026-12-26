import { beforeEach, describe, expect, it, vi } from "vitest";
import { artifactToCanvas, buildCaptioningTask, buildEnhancementTask, buildGenerationTask, buildSegmentationTask, buildAiProvenance, buildDualColorGuideMaskAsset, buildDualColorAiMaskAsset, buildGuideImageAssetForMode, buildInpaintingTask, buildRasterLayerContentImageAsset, buildScopedCompositeImageAsset, buildSelectedLayersImageAsset, buildSelectionMaskAsset, convertAiMaskToAlphaMask, createGuideMaskUnion, splitMaskIntoConnectedComponents } from "./editingSupport";
import * as documents from "../../editor/documents";
import type { DocumentState, RasterLayer } from "../../editor/types";
import { installPixelCanvasMock, setPixel } from "../../test/pixelCanvasMock";

function makeLayer(id: string, visible = true): RasterLayer {
  const canvas = document.createElement("canvas");
  canvas.width = 32;
  canvas.height = 32;
  return {
    id,
    type: "raster",
    name: id,
    canvas,
    x: 0,
    y: 0,
    visible,
    opacity: 1,
    locked: false,
    effects: [],
  };
}

function makeDocument(layers: RasterLayer[]): DocumentState {
  return {
    id: "doc-1",
    name: "Test",
    width: 200,
    height: 100,
    zoom: 1,
    panX: 0,
    panY: 0,
    dirty: false,
    layers,
    activeLayerId: layers[0]?.id ?? "",
    selectedLayerIds: [],
    history: [],
    historyIndex: 0,
    sourcePath: null,
    projectPath: null,
    background: "white",
    undoStack: [],
    redoStack: [],
    cropRect: null,
    selectionRect: null,
    selectionShape: "rect",
    selectionInverted: false,
    selectionPath: null,
    selectionMask: null,
    guides: [],
    customFonts: [],
  };
}

interface MockCanvasContext {
  drawImage: ReturnType<typeof vi.fn>;
  createImageData: ReturnType<typeof vi.fn>;
  getImageData: ReturnType<typeof vi.fn>;
  putImageData: ReturnType<typeof vi.fn>;
}

function createMockCanvasContext(imageData: ImageData): MockCanvasContext {
  return {
    drawImage: vi.fn(),
    createImageData: vi.fn((width: number, height: number) => new ImageData(width, height)),
    getImageData: vi.fn(() => imageData),
    putImageData: vi.fn(),
  };
}

describe("ai editing support", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("exports selection masks as opaque black and white while preserving dimensions", () => {
    const originalCreateElement = document.createElement.bind(document);
    const doc = makeDocument([makeLayer("layer-a")]);
    const selectionMask = document.createElement("canvas");
    selectionMask.width = 3;
    selectionMask.height = 2;

    const sourcePixels = new Uint8ClampedArray([
      255, 255, 255, 255,
      255, 255, 255, 0,
      255, 255, 255, 32,
      255, 255, 255, 0,
      255, 255, 255, 255,
      255, 255, 255, 0,
    ]);

    const sourceContext = createMockCanvasContext(new ImageData(sourcePixels, 3, 2));
    const exportedMask = document.createElement("canvas");
    const exportedContext = createMockCanvasContext(new ImageData(3, 2));
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    getContextSpy.mockImplementation(function (this: HTMLCanvasElement) {
      if (this === selectionMask) {
        return sourceContext as unknown as CanvasRenderingContext2D;
      }
      if (this === exportedMask) {
        return exportedContext as unknown as CanvasRenderingContext2D;
      }
      return null;
    });

    const dataUrlSpy = vi.spyOn(exportedMask, "toDataURL").mockReturnValue("data:image/png;base64,BINARY_MASK");
    const createElementSpy = vi.spyOn(document, "createElement");
    createElementSpy.mockImplementation(((tagName: string) => {
      if (tagName === "canvas") {
        return exportedMask;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    doc.selectionMask = selectionMask;

    const asset = buildSelectionMaskAsset(doc);

    expect(asset).toEqual({
      kind: "mask",
      mimeType: "image/png",
      data: "data:image/png;base64,BINARY_MASK",
      width: 3,
      height: 2,
    });
    expect(exportedMask.width).toBe(3);
    expect(exportedMask.height).toBe(2);
    expect(exportedContext.putImageData).toHaveBeenCalledTimes(1);
    const normalized = exportedContext.putImageData.mock.calls[0][0] as ImageData;
    expect(Array.from(normalized.data)).toEqual([
      0, 0, 0, 255,
      255, 255, 255, 255,
      0, 0, 0, 255,
      255, 255, 255, 255,
      0, 0, 0, 255,
      255, 255, 255, 255,
    ]);
    expect(dataUrlSpy).toHaveBeenCalledWith("image/png");
  });

  it("returns null when no selection mask exists", () => {
    const doc = makeDocument([makeLayer("layer-a")]);

    expect(buildSelectionMaskAsset(doc)).toBeNull();
  });

  it("builds segmentation tasks with the requested mode", () => {
    const task = buildSegmentationTask("object", {
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,AAA",
      width: 64,
      height: 32,
    }, "red mug");

    expect(task.family).toBe("segmentation");
    expect(task.options?.mode).toBe("object");
    expect(task.prompt).toBe("red mug");
  });

  it("builds enhancement tasks with intensity and scaling", () => {
    const task = buildEnhancementTask("upscale", {
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,AAA",
      width: 80,
      height: 60,
    }, { intensity: 0.7, scaleFactor: 2 });

    expect(task.options?.operation).toBe("upscale");
    expect(task.options?.intensity).toBe(0.7);
    expect(task.options?.scaleFactor).toBe(2);
  });

  it("creates provenance records from completed AI tasks", () => {
    const provenance = buildAiProvenance({
      ok: true,
      providerId: "openai-compatible",
      family: "generation",
      taskId: "task-1",
      model: "stub-deterministic-v2",
      artifacts: [],
      warnings: ["offline"],
    }, "style-transfer", "film look");

    expect(provenance.operation).toBe("style-transfer");
    expect(provenance.prompt).toBe("film look");
    expect(provenance.warnings).toEqual(["offline"]);
  });

  it("builds generation tasks with reference images", () => {
    const task = buildGenerationTask("expand the skyline", 1200, 800, [{
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,AAA",
    }]);

    expect(task.options?.width).toBe(1200);
    expect(task.input?.referenceImages).toHaveLength(1);
  });

  it("builds restore enhancement tasks with correct operation", () => {
    const task = buildEnhancementTask("restore", {
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,BBB",
      width: 200,
      height: 150,
    }, { intensity: 0.8 });

    expect(task.family).toBe("enhancement");
    expect(task.options?.operation).toBe("restore");
    expect(task.options?.intensity).toBe(0.8);
    expect(task.input.image.width).toBe(200);
  });

  it("builds inpainting tasks with guide mode metadata", () => {
    const task = buildInpaintingTask({
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,SOURCE",
      width: 80,
      height: 60,
    }, {
      kind: "mask",
      mimeType: "image/png",
      data: "data:image/png;base64,MASK",
      width: 80,
      height: 60,
    }, "Add a shadow", "replace", { guideMode: "shadow-add" });

    expect(task.options?.guideMode).toBe("shadow-add");
    expect(task.input.mask).toBeDefined();
  });

  it("builds inpainting tasks without guide image or transport fields", () => {
    const task = buildInpaintingTask({
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,SOURCE",
      width: 80,
      height: 60,
    }, {
      kind: "mask",
      mimeType: "image/png",
      data: "data:image/png;base64,MASK",
      width: 80,
      height: 60,
    }, "Move the object", "replace", { guideMode: "move-object" });

    expect(task.options?.guideMode).toBe("move-object");
    expect((task.input as Record<string, unknown>).guideImage).toBeUndefined();
    expect((task.options as Record<string, unknown>).transport).toBeUndefined();
  });

  it("builds a dual-colour shadow guide image with red caster and black surface semantics", () => {
    const originalCreateElement = document.createElement.bind(document);
    const casterMask = document.createElement("canvas");
    casterMask.width = 2;
    casterMask.height = 1;
    const surfaceMask = document.createElement("canvas");
    surfaceMask.width = 2;
    surfaceMask.height = 1;

    const casterContext = createMockCanvasContext(new ImageData(new Uint8ClampedArray([
      255, 255, 255, 255,
      0, 0, 0, 0,
    ]), 2, 1));
    const surfaceContext = createMockCanvasContext(new ImageData(new Uint8ClampedArray([
      0, 0, 0, 0,
      255, 255, 255, 255,
    ]), 2, 1));
    const guideCanvas = document.createElement("canvas");
    const guideContext = createMockCanvasContext(new ImageData(2, 1));

    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
      if (this === casterMask) {
        return casterContext as unknown as CanvasRenderingContext2D;
      }
      if (this === surfaceMask) {
        return surfaceContext as unknown as CanvasRenderingContext2D;
      }
      if (this === guideCanvas) {
        return guideContext as unknown as CanvasRenderingContext2D;
      }
      return null;
    });

    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      if (tagName === "canvas") {
        return guideCanvas;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);
    vi.spyOn(guideCanvas, "toDataURL").mockReturnValue("data:image/png;base64,DUALGUIDE");

    const asset = buildDualColorAiMaskAsset(casterMask, surfaceMask);

    expect(asset).toEqual({
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,DUALGUIDE",
      width: 2,
      height: 1,
    });
    const guidePixels = guideContext.putImageData.mock.calls[0][0] as ImageData;
    expect(Array.from(guidePixels.data)).toEqual([
      255, 0, 0, 255,
      0, 0, 0, 255,
    ]);
  });

  it("buildGuideImageAssetForMode allows shadow-remove with black-only guidance", () => {
    installPixelCanvasMock();
    const surfaceMask = document.createElement("canvas");
    surfaceMask.width = 3;
    surfaceMask.height = 1;
    setPixel(surfaceMask, 1, 0, { r: 255, g: 255, b: 255, a: 255 });

    const asset = buildGuideImageAssetForMode("shadow-remove", null, surfaceMask);

    expect(asset).not.toBeNull();
    expect(asset).toMatchObject({
      kind: "image",
      mimeType: "image/png",
      width: 3,
      height: 1,
    });
  });

  it("buildGuideImageAssetForMode keeps add-shadow requiring both guides", () => {
    installPixelCanvasMock();
    const surfaceMask = document.createElement("canvas");
    surfaceMask.width = 3;
    surfaceMask.height = 1;
    setPixel(surfaceMask, 1, 0, { r: 255, g: 255, b: 255, a: 255 });

    expect(buildGuideImageAssetForMode("shadow-add", null, surfaceMask)).toBeNull();
  });

  it("buildDualColorGuideMaskAsset wraps guide image as a mask asset", () => {
    installPixelCanvasMock();
    const casterMask = document.createElement("canvas");
    casterMask.width = 3;
    casterMask.height = 1;
    setPixel(casterMask, 0, 0, { r: 255, g: 255, b: 255, a: 255 });
    const surfaceMask = document.createElement("canvas");
    surfaceMask.width = 3;
    surfaceMask.height = 1;
    setPixel(surfaceMask, 1, 0, { r: 255, g: 255, b: 255, a: 255 });

    const asset = buildDualColorGuideMaskAsset("shadow-add", casterMask, surfaceMask);

    expect(asset).not.toBeNull();
    expect(asset).toMatchObject({
      kind: "mask",
      mimeType: "image/png",
      width: 3,
      height: 1,
    });
  });

  it("buildDualColorGuideMaskAsset returns null when guide image cannot be built", () => {
    installPixelCanvasMock();
    const surfaceMask = document.createElement("canvas");
    surfaceMask.width = 3;
    surfaceMask.height = 1;
    setPixel(surfaceMask, 1, 0, { r: 255, g: 255, b: 255, a: 255 });

    expect(buildDualColorGuideMaskAsset("shadow-add", null, surfaceMask)).toBeNull();
  });

  it("builds generation tasks for thumbnail with specific dimensions and reference", () => {
    const task = buildGenerationTask("psychedelic background, surprised face with open mouth", 256, 256, [{
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,CCC",
      width: 1024,
      height: 768,
    }]);

    expect(task.family).toBe("generation");
    expect(task.prompt).toBe("psychedelic background, surprised face with open mouth");
    expect(task.options?.width).toBe(256);
    expect(task.options?.height).toBe(256);
    expect(task.input?.referenceImages).toHaveLength(1);
    expect(task.input?.referenceImages?.[0].width).toBe(1024);
  });

  it("artifactToCanvas uses expected output dimensions instead of returned natural size", async () => {
    const image = { naturalWidth: 300, naturalHeight: 200 } as HTMLImageElement;
    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      blob: async () => new Blob(["img"], { type: "image/png" }),
    } as Response);
    vi.spyOn(documents, "blobToImage").mockResolvedValue(image);

    const canvas = await artifactToCanvas({
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,AAA",
    }, {
      expectedWidth: 800,
      expectedHeight: 600,
    });
    expect(canvas.width).toBe(800);
    expect(canvas.height).toBe(600);
  });

  it("artifactToCanvas preserves aspect ratio by fitting on the longer expected side", async () => {
    const image = { naturalWidth: 1200, naturalHeight: 600 } as HTMLImageElement;
    const fittedCanvasContext = createMockCanvasContext(new ImageData(1, 1));
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    getContextSpy.mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
      if (contextId !== "2d") {
        return null;
      }
      if (this.width === 800 && this.height === 600) {
        return fittedCanvasContext as unknown as CanvasRenderingContext2D;
      }
      return originalGetContext.call(this, contextId) as CanvasRenderingContext2D | null;
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      blob: async () => new Blob(["img"], { type: "image/png" }),
    } as Response);
    vi.spyOn(documents, "blobToImage").mockResolvedValue(image);

    const canvas = await artifactToCanvas({
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,AAA",
    }, {
      expectedWidth: 800,
      expectedHeight: 600,
    });

    expect(canvas.width).toBe(800);
    expect(canvas.height).toBe(600);
    expect(fittedCanvasContext.drawImage).toHaveBeenCalledWith(image, -200, 0, 1200, 600);
  });

  it("artifactToCanvas can extract a layer-sized region from a document-sized AI result", async () => {
    const image = { naturalWidth: 1200, naturalHeight: 600 } as HTMLImageElement;
    const fittedCanvasContext = createMockCanvasContext(new ImageData(1, 1));
    const extractedCanvasContext = createMockCanvasContext(new ImageData(1, 1));
    const originalGetContext = HTMLCanvasElement.prototype.getContext;
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    getContextSpy.mockImplementation(function (this: HTMLCanvasElement, contextId: string) {
      if (contextId !== "2d") {
        return null;
      }
      if (this.width === 800 && this.height === 600) {
        return fittedCanvasContext as unknown as CanvasRenderingContext2D;
      }
      if (this.width === 200 && this.height === 150) {
        return extractedCanvasContext as unknown as CanvasRenderingContext2D;
      }
      return originalGetContext.call(this, contextId) as CanvasRenderingContext2D | null;
    });

    vi.spyOn(globalThis, "fetch").mockResolvedValue({
      blob: async () => new Blob(["img"], { type: "image/png" }),
    } as Response);
    vi.spyOn(documents, "blobToImage").mockResolvedValue(image);

    const canvas = await artifactToCanvas({
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,AAA",
    }, {
      expectedWidth: 800,
      expectedHeight: 600,
      extractRegion: { x: 50, y: 30, width: 200, height: 150 },
    });

    expect(canvas.width).toBe(200);
    expect(canvas.height).toBe(150);
    expect(fittedCanvasContext.drawImage).toHaveBeenCalledWith(image, -200, 0, 1200, 600);
    expect(extractedCanvasContext.drawImage).toHaveBeenCalledWith(
      expect.objectContaining({ width: 800, height: 600 }),
      50,
      30,
      200,
      150,
      0,
      0,
      200,
      150,
    );
  });

  it("buildSelectedLayersImageAsset composites only the selected layers", () => {
    const selectedA = makeLayer("layer-a");
    const selectedB = makeLayer("layer-b");
    const unselected = makeLayer("layer-c");
    const doc = makeDocument([selectedA, selectedB, unselected]);
    doc.activeLayerId = selectedA.id;
    doc.selectedLayerIds = [selectedA.id, selectedB.id];

    const compositeSpy = vi.spyOn(documents, "compositeDocumentOnto");

    const asset = buildSelectedLayersImageAsset(doc);

    expect(asset.width).toBe(200);
    expect(asset.height).toBe(100);
    expect(compositeSpy).toHaveBeenCalledTimes(1);
    expect(compositeSpy.mock.calls[0][1].layers.map((layer) => layer.id)).toEqual(["layer-a", "layer-b"]);
  });

  it("buildScopedCompositeImageAsset returns selected-layers asset metadata", () => {
    const doc = makeDocument([makeLayer("layer-a")]);
    const selectedSpy = vi.spyOn(documents, "compositeDocumentOnto");

    const result = buildScopedCompositeImageAsset(doc, "selected-layers");

    expect(result.inputScope).toBe("selected-layers");
    expect(result.debugLabel).toBe("selected-layers");
    expect(result.asset.width).toBe(200);
    expect(selectedSpy).toHaveBeenCalledTimes(1);
  });

  it("builds captioning tasks with image, detail, and prompt", () => {
    const image = {
      kind: "image" as const,
      mimeType: "image/png" as const,
      data: "data:image/png;base64,AAA",
      width: 80,
      height: 60,
    };

    const task = buildCaptioningTask(image, "brief", "Write an accessible image caption.");

    expect(task).toMatchObject({
      family: "captioning",
      prompt: "Write an accessible image caption.",
      input: { image },
      options: { detail: "brief" },
    });
    expect(task.id).toMatch(/^ai-caption-/);
  });

  it("buildRasterLayerContentImageAsset crops oversized raster content to tight bounds", () => {
    installPixelCanvasMock();
    const layer = makeLayer("layer-a");
    layer.canvas.width = 40;
    layer.canvas.height = 30;
    setPixel(layer.canvas, 12, 8, { r: 255, g: 255, b: 255, a: 255 });
    setPixel(layer.canvas, 19, 13, { r: 255, g: 255, b: 255, a: 255 });

    const result = buildRasterLayerContentImageAsset(layer);

    expect(result.boundsLocal).toEqual({ x: 12, y: 8, width: 8, height: 6 });
    expect(result.asset.width).toBe(8);
    expect(result.asset.height).toBe(6);
  });

  it("splitMaskIntoConnectedComponents returns separate connected black-mask islands", () => {
    installPixelCanvasMock();
    const mask = document.createElement("canvas");
    mask.width = 6;
    mask.height = 5;
    setPixel(mask, 0, 0, { r: 255, g: 255, b: 255, a: 255 });
    setPixel(mask, 1, 0, { r: 255, g: 255, b: 255, a: 255 });
    setPixel(mask, 4, 3, { r: 255, g: 255, b: 255, a: 255 });
    setPixel(mask, 4, 4, { r: 255, g: 255, b: 255, a: 255 });
    setPixel(mask, 5, 4, { r: 255, g: 255, b: 255, a: 255 });

    const components = splitMaskIntoConnectedComponents(mask);

    expect(components).toHaveLength(2);
    expect(components[0]).toMatchObject({
      pixelCount: 3,
      bounds: { x: 4, y: 3, width: 2, height: 2 },
    });
    expect(components[1]).toMatchObject({
      pixelCount: 2,
      bounds: { x: 0, y: 0, width: 2, height: 1 },
    });
  });

  it("splitMaskIntoConnectedComponents uses 4-way adjacency", () => {
    installPixelCanvasMock();
    const mask = document.createElement("canvas");
    mask.width = 3;
    mask.height = 3;
    setPixel(mask, 0, 0, { r: 255, g: 255, b: 255, a: 255 });
    setPixel(mask, 1, 1, { r: 255, g: 255, b: 255, a: 255 });

    const components = splitMaskIntoConnectedComponents(mask);

    expect(components).toHaveLength(2);
    expect(components.map((entry) => entry.pixelCount)).toEqual([1, 1]);
  });

  it("splitMaskIntoConnectedComponents sorts larger destinations before tiny specks", () => {
    installPixelCanvasMock();
    const mask = document.createElement("canvas");
    mask.width = 7;
    mask.height = 5;
    setPixel(mask, 0, 0, { r: 255, g: 255, b: 255, a: 255 });
    setPixel(mask, 4, 1, { r: 255, g: 255, b: 255, a: 255 });
    setPixel(mask, 5, 1, { r: 255, g: 255, b: 255, a: 255 });
    setPixel(mask, 4, 2, { r: 255, g: 255, b: 255, a: 255 });

    const components = splitMaskIntoConnectedComponents(mask);

    expect(components.map((entry) => entry.pixelCount)).toEqual([3, 1]);
    expect(components[0].bounds).toEqual({ x: 4, y: 1, width: 2, height: 2 });
    expect(components[1].bounds).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });

  it("createGuideMaskUnion merges source and destination masks into one edit mask", () => {
    installPixelCanvasMock();
    const sourceMask = document.createElement("canvas");
    sourceMask.width = 4;
    sourceMask.height = 4;
    const destinationMask = document.createElement("canvas");
    destinationMask.width = 4;
    destinationMask.height = 4;

    setPixel(sourceMask, 0, 0, { r: 255, g: 255, b: 255, a: 255 });
    setPixel(destinationMask, 3, 3, { r: 255, g: 255, b: 255, a: 255 });

    const merged = createGuideMaskUnion(sourceMask, destinationMask);

    expect(merged).not.toBeNull();
    expect(merged?.width).toBe(4);
    expect(merged?.height).toBe(4);
    expect(setPixel).toBeDefined();
    const mergedCtx = merged!.getContext("2d");
    const mergedData = mergedCtx!.getImageData(0, 0, 4, 4).data;
    expect(mergedData[3]).toBe(255);
    expect(mergedData[((3 * 4) + 3) * 4 + 3]).toBe(255);
  });
});

describe("convertAiMaskToAlphaMask", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("converts white AI pixels to alpha=255 (selected)", () => {
    const originalCreateElement = document.createElement.bind(document);
    const sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = 2;
    sourceCanvas.height = 1;

    const sourcePixels = new Uint8ClampedArray([
      255, 255, 255, 255,
      255, 255, 255, 255,
    ]);

    const sourceContext = createMockCanvasContext(new ImageData(sourcePixels, 2, 1));
    const outputCanvas = document.createElement("canvas");
    const outputContext = createMockCanvasContext(new ImageData(2, 1));
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    getContextSpy.mockImplementation(function (this: HTMLCanvasElement) {
      if (this === sourceCanvas) {
        return sourceContext as unknown as CanvasRenderingContext2D;
      }
      if (this === outputCanvas) {
        return outputContext as unknown as CanvasRenderingContext2D;
      }
      return null;
    });

    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      if (tagName === "canvas") {
        return outputCanvas;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    const result = convertAiMaskToAlphaMask(sourceCanvas);

    expect(result).toBe(outputCanvas);
    expect(outputContext.putImageData).toHaveBeenCalledTimes(1);
    const converted = outputContext.putImageData.mock.calls[0][0] as ImageData;
    expect(Array.from(converted.data)).toEqual([
      255, 255, 255, 255,
      255, 255, 255, 255,
    ]);
  });

  it("converts black AI pixels to alpha=0 (not selected)", () => {
    const originalCreateElement = document.createElement.bind(document);
    const sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = 2;
    sourceCanvas.height = 1;

    const sourcePixels = new Uint8ClampedArray([
      0, 0, 0, 255,
      0, 0, 0, 255,
    ]);

    const sourceContext = createMockCanvasContext(new ImageData(sourcePixels, 2, 1));
    const outputCanvas = document.createElement("canvas");
    const outputContext = createMockCanvasContext(new ImageData(2, 1));
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    getContextSpy.mockImplementation(function (this: HTMLCanvasElement) {
      if (this === sourceCanvas) {
        return sourceContext as unknown as CanvasRenderingContext2D;
      }
      if (this === outputCanvas) {
        return outputContext as unknown as CanvasRenderingContext2D;
      }
      return null;
    });

    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      if (tagName === "canvas") {
        return outputCanvas;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    const result = convertAiMaskToAlphaMask(sourceCanvas);

    expect(result).toBe(outputCanvas);
    expect(outputContext.putImageData).toHaveBeenCalledTimes(1);
    const converted = outputContext.putImageData.mock.calls[0][0] as ImageData;
    expect(Array.from(converted.data)).toEqual([
      0, 0, 0, 0,
      0, 0, 0, 0,
    ]);
  });

  it("correctly converts a mixed mask with white and black pixels", () => {
    const originalCreateElement = document.createElement.bind(document);
    const sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = 2;
    sourceCanvas.height = 2;

    const sourcePixels = new Uint8ClampedArray([
      255, 255, 255, 255,
      0, 0, 0, 255,
      0, 0, 0, 255,
      255, 255, 255, 255,
    ]);

    const sourceContext = createMockCanvasContext(new ImageData(sourcePixels, 2, 2));
    const outputCanvas = document.createElement("canvas");
    const outputContext = createMockCanvasContext(new ImageData(2, 2));
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    getContextSpy.mockImplementation(function (this: HTMLCanvasElement) {
      if (this === sourceCanvas) {
        return sourceContext as unknown as CanvasRenderingContext2D;
      }
      if (this === outputCanvas) {
        return outputContext as unknown as CanvasRenderingContext2D;
      }
      return null;
    });

    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      if (tagName === "canvas") {
        return outputCanvas;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    const result = convertAiMaskToAlphaMask(sourceCanvas);

    expect(result).toBe(outputCanvas);
    expect(outputContext.putImageData).toHaveBeenCalledTimes(1);
    const converted = outputContext.putImageData.mock.calls[0][0] as ImageData;
    expect(Array.from(converted.data)).toEqual([
      255, 255, 255, 255,
      0, 0, 0, 0,
      0, 0, 0, 0,
      255, 255, 255, 255,
    ]);
  });

  it("treats gray pixel R=128 as selected (R > 127)", () => {
    const originalCreateElement = document.createElement.bind(document);
    const sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = 1;
    sourceCanvas.height = 1;

    const sourcePixels = new Uint8ClampedArray([128, 128, 128, 255]);

    const sourceContext = createMockCanvasContext(new ImageData(sourcePixels, 1, 1));
    const outputCanvas = document.createElement("canvas");
    const outputContext = createMockCanvasContext(new ImageData(1, 1));
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    getContextSpy.mockImplementation(function (this: HTMLCanvasElement) {
      if (this === sourceCanvas) {
        return sourceContext as unknown as CanvasRenderingContext2D;
      }
      if (this === outputCanvas) {
        return outputContext as unknown as CanvasRenderingContext2D;
      }
      return null;
    });

    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      if (tagName === "canvas") {
        return outputCanvas;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    const result = convertAiMaskToAlphaMask(sourceCanvas);

    expect(result).toBe(outputCanvas);
    expect(outputContext.putImageData).toHaveBeenCalledTimes(1);
    const converted = outputContext.putImageData.mock.calls[0][0] as ImageData;
    expect(Array.from(converted.data)).toEqual([255, 255, 255, 255]);
  });

  it("treats dark gray pixel R=127 as not selected (R <= 127)", () => {
    const originalCreateElement = document.createElement.bind(document);
    const sourceCanvas = document.createElement("canvas");
    sourceCanvas.width = 1;
    sourceCanvas.height = 1;

    const sourcePixels = new Uint8ClampedArray([127, 127, 127, 255]);

    const sourceContext = createMockCanvasContext(new ImageData(sourcePixels, 1, 1));
    const outputCanvas = document.createElement("canvas");
    const outputContext = createMockCanvasContext(new ImageData(1, 1));
    const getContextSpy = vi.spyOn(HTMLCanvasElement.prototype, "getContext");
    getContextSpy.mockImplementation(function (this: HTMLCanvasElement) {
      if (this === sourceCanvas) {
        return sourceContext as unknown as CanvasRenderingContext2D;
      }
      if (this === outputCanvas) {
        return outputContext as unknown as CanvasRenderingContext2D;
      }
      return null;
    });

    vi.spyOn(document, "createElement").mockImplementation(((tagName: string) => {
      if (tagName === "canvas") {
        return outputCanvas;
      }
      return originalCreateElement(tagName);
    }) as typeof document.createElement);

    const result = convertAiMaskToAlphaMask(sourceCanvas);

    expect(result).toBe(outputCanvas);
    expect(outputContext.putImageData).toHaveBeenCalledTimes(1);
    const converted = outputContext.putImageData.mock.calls[0][0] as ImageData;
    expect(Array.from(converted.data)).toEqual([0, 0, 0, 0]);
  });
});
