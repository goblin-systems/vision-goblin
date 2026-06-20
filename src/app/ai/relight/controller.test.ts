import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeNewDocument } from "../../../editor/actions/documentActions";
import type { RasterLayer } from "../../../editor/types";
import { installPixelCanvasMock, readPixel, setPixel } from "../../../test/pixelCanvasMock";
import type { AiController } from "../controller";
import type { AiJobRecord } from "../jobQueue";
import type { AiTaskSuccess } from "../contracts";

const editingSupportMocks = vi.hoisted(() => ({
  artifactToCanvas: vi.fn(),
  waitForJob: vi.fn(),
  getImageArtifact: vi.fn(),
  saveDebugImage: vi.fn(),
}));

vi.mock("../editingSupport", async () => {
  const actual = await vi.importActual<typeof import("../editingSupport")>("../editingSupport");
  return {
    ...actual,
    artifactToCanvas: editingSupportMocks.artifactToCanvas,
    waitForJob: editingSupportMocks.waitForJob,
    getImageArtifact: editingSupportMocks.getImageArtifact,
  };
});

function makeSuccessResponse(): AiTaskSuccess {
  return {
    ok: true,
    providerId: "gemini",
    family: "inpainting",
    taskId: "relight-task-123",
    model: "gemini-test",
    artifacts: [{
      kind: "image",
      mimeType: "image/png",
      data: "data:image/png;base64,RELIGHT",
      width: 120,
      height: 90,
    }],
    warnings: [],
  };
}

function makeCompletedJob(response: AiTaskSuccess): AiJobRecord {
  return {
    id: "job-1",
    title: "AI relight",
    kind: "task",
    status: "completed",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    attemptedProviderIds: ["gemini"],
    attemptCount: 1,
    canRetry: false,
    canCancel: false,
    message: "Done",
    taskResult: {
      ok: true,
      attemptedProviderIds: ["gemini"],
      primaryProviderId: "gemini",
      fallbackProviderIds: [],
      fallbackUsed: false,
      degradedMode: false,
      response,
    },
  };
}

function makeLayer(): RasterLayer {
  const doc = makeNewDocument("Doc", 120, 90, 100, "transparent");
  const layer = doc.layers[0];
  if (!layer || layer.type !== "raster") {
    throw new Error("Expected starter raster layer");
  }
  layer.canvas.width = 40;
  layer.canvas.height = 30;
  layer.x = 20;
  layer.y = 10;
  return layer;
}

describe("relight workflow controller", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    installPixelCanvasMock();
  });

  it("replaces the full cropped layer content for selected-layers relight applies", async () => {
    const doc = makeNewDocument("Doc", 120, 90, 100, "transparent");
    const layer = makeLayer();
    doc.layers[0] = layer;
    doc.activeLayerId = layer.id;

    setPixel(layer.canvas, 5, 6, { r: 10, g: 20, b: 30, a: 255 });
    setPixel(layer.canvas, 9, 8, { r: 40, g: 50, b: 60, a: 255 });

    const mask = document.createElement("canvas");
    mask.width = doc.width;
    mask.height = doc.height;
    setPixel(mask, 25, 16, { r: 255, g: 255, b: 255, a: 255 });

    const relitCrop = document.createElement("canvas");
    relitCrop.width = 5;
    relitCrop.height = 3;
    setPixel(relitCrop, 0, 0, { r: 200, g: 210, b: 220, a: 255 });
    setPixel(relitCrop, 4, 2, { r: 150, g: 160, b: 170, a: 255 });

    const response = makeSuccessResponse();
    const aiController: AiController = {
      bind: vi.fn(),
      render: vi.fn(),
      focusSettings: vi.fn(async () => {}),
      focusJobs: vi.fn(async () => {}),
      subscribeJobs: vi.fn(() => () => {}),
      getJob: vi.fn(() => null),
      queueTask: vi.fn(() => makeCompletedJob(response)),
      queueValidation: vi.fn(() => makeCompletedJob(response)),
      discoverModels: vi.fn(async () => {}),
    };

    editingSupportMocks.waitForJob.mockResolvedValue(makeCompletedJob(response));
    editingSupportMocks.getImageArtifact.mockReturnValue(response.artifacts[0]);
    editingSupportMocks.artifactToCanvas.mockResolvedValue(relitCrop);

    const renderEditorState = vi.fn();
    const showToast = vi.fn();
    const log = vi.fn();
    const saveDebugImage = vi.fn();
    const { createRelightWorkflowController } = await import("./controller");

    const controller = createRelightWorkflowController({
      aiController,
      renderEditorState,
      showToast,
      log,
      saveDebugImage,
      getPrimaryProviderIdForFamily: () => "gemini",
    });

    await controller.apply({
      doc,
      layer,
      session: {
        inputScope: "selected-layers",
        prompt: "Add a warm side light.",
        mask,
        lights: [{
          id: "light-1",
          x: 80,
          y: 20,
          color: "#fff0c2",
          intensity: 72,
          direction: { x: -0.6, y: 0.8 },
        }],
      },
    });

    expect(readPixel(layer.canvas, 5, 6)).toMatchObject({ r: 200, g: 210, b: 220, a: 255 });
    expect(readPixel(layer.canvas, 9, 8)).toMatchObject({ r: 150, g: 160, b: 170, a: 255 });
    expect(doc.undoStack).toHaveLength(1);
    expect(doc.history[0]).toBe("AI Relight");
    expect(layer.aiProvenance).toMatchObject({ operation: "relight", providerId: "gemini" });
    expect(renderEditorState).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith("AI relight applied.", "success");
  });

  it("extracts the full relighted layer region for visible-content scope", async () => {
    const doc = makeNewDocument("Doc", 120, 90, 100, "transparent");
    const layer = makeLayer();
    doc.layers[0] = layer;
    doc.activeLayerId = layer.id;

    setPixel(layer.canvas, 2, 2, { r: 10, g: 20, b: 30, a: 255 });
    setPixel(layer.canvas, 3, 2, { r: 40, g: 50, b: 60, a: 255 });

    const mask = document.createElement("canvas");
    mask.width = doc.width;
    mask.height = doc.height;
    setPixel(mask, layer.x + 2, layer.y + 2, { r: 255, g: 255, b: 255, a: 255 });

    const relitDocument = document.createElement("canvas");
    relitDocument.width = doc.width;
    relitDocument.height = doc.height;
    setPixel(relitDocument, layer.x + 2, layer.y + 2, { r: 200, g: 210, b: 220, a: 255 });
    setPixel(relitDocument, layer.x + 3, layer.y + 2, { r: 150, g: 160, b: 170, a: 255 });

    const response = makeSuccessResponse();
    const aiController: AiController = {
      bind: vi.fn(),
      render: vi.fn(),
      focusSettings: vi.fn(async () => {}),
      focusJobs: vi.fn(async () => {}),
      subscribeJobs: vi.fn(() => () => {}),
      getJob: vi.fn(() => null),
      queueTask: vi.fn(() => makeCompletedJob(response)),
      queueValidation: vi.fn(() => makeCompletedJob(response)),
      discoverModels: vi.fn(async () => {}),
    };

    editingSupportMocks.waitForJob.mockResolvedValue(makeCompletedJob(response));
    editingSupportMocks.getImageArtifact.mockReturnValue(response.artifacts[0]);
    editingSupportMocks.artifactToCanvas.mockResolvedValue(relitDocument);

    const { createRelightWorkflowController } = await import("./controller");
    const controller = createRelightWorkflowController({
      aiController,
      renderEditorState: vi.fn(),
      showToast: vi.fn(),
      log: vi.fn(),
      saveDebugImage: vi.fn(),
      getPrimaryProviderIdForFamily: () => "gemini",
    });

    await controller.apply({
      doc,
      layer,
      session: {
        inputScope: "visible-content",
        prompt: "Cool the shadows slightly.",
        mask,
        lights: [{
          id: "light-1",
          x: 60,
          y: 20,
          color: "#ddeeff",
          intensity: 60,
          direction: null,
        }],
      },
    });

    expect(readPixel(layer.canvas, 2, 2)).toMatchObject({ r: 200, g: 210, b: 220, a: 255 });
    expect(readPixel(layer.canvas, 3, 2)).toMatchObject({ r: 150, g: 160, b: 170, a: 255 });
  });
});
