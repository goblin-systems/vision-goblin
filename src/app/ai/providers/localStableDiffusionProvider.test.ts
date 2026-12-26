import { describe, expect, it, vi } from "vitest";
import { createLocalAiProvider } from "./localStableDiffusionProvider";
import { AI_TASK_FAMILIES, type AiCaptioningTask, type AiEnhancementTask, type AiGenerationTask, type AiInpaintingTask, type AiSegmentationTask, type AiTextReplacementTask } from "../types";

describe("local AI provider", () => {
  it("advertises every AI task family under the product-level provider id", () => {
    const provider = createLocalAiProvider({ invoke: vi.fn() });

    expect(provider.id).toBe("local-ai");
    expect(provider.displayName).toBe("Local AI");
    expect(provider.supportedFamilies).toEqual(AI_TASK_FAMILIES);
  });

  it("invokes native local image inference for generation", async () => {
    const invoke = vi.fn(async () => ({
      model: "C:/models/qwen.gguf",
      image: "data:image/png;base64,AAAA",
      mimeType: "image/png",
      width: 512,
      height: 512,
    }));
    const provider = createLocalAiProvider({
      executablePath: "C:/tools/sd-vulkan.exe",
      backend: "vulkan",
      modelPath: "C:/models/qwen.gguf",
      vaePath: "C:/models/vae.gguf",
      imageEncoderPath: "C:/models/clip-vision.gguf",
      imageAdapterPath: "C:/models/ip-adapter.gguf",
      extraArgs: "--threads 8",
      invoke,
    });
    const task: AiGenerationTask = {
      id: "local-gen-1",
      family: "generation",
      prompt: "a goblin camera",
      input: {
        referenceImages: [
          { kind: "image", mimeType: "image/png", data: "data:image/png;base64,REF_ONE" },
          { kind: "image", mimeType: "image/jpeg", data: "data:image/jpeg;base64,REF_TWO" },
        ],
      },
      options: { width: 512, height: 512 },
    };

    const result = await provider.execute({ task });

    expect(result.ok).toBe(true);
    expect(invoke).toHaveBeenCalledWith("local_image_infer", {
      request: expect.objectContaining({
        taskId: "local-gen-1",
        family: "generation",
        executablePath: "C:/tools/sd-vulkan.exe",
        backend: "vulkan",
        modelPath: "C:/models/qwen.gguf",
        vaePath: "C:/models/vae.gguf",
        imageEncoderPath: "C:/models/clip-vision.gguf",
        imageAdapterPath: "C:/models/ip-adapter.gguf",
        extraArgs: "--threads 8",
        referenceImages: ["data:image/png;base64,REF_ONE", "data:image/jpeg;base64,REF_TWO"],
        operation: null,
        intensity: null,
        scaleFactor: null,
        guideMode: null,
        structuredContext: null,
      }),
    });
    if (!result.ok) throw new Error("Expected success");
    expect(result.artifacts[0]).toMatchObject({ kind: "image", purpose: "generated" });
  });

  it("sends input image and mask for inpainting", async () => {
    const invoke = vi.fn(async () => ({ model: "model.gguf", image: "data:image/png;base64,BBBB", mimeType: "image/png" }));
    const provider = createLocalAiProvider({ modelPath: "model.gguf", invoke });
    const task: AiInpaintingTask = {
      id: "local-inpaint-1",
      family: "inpainting",
      prompt: "remove object",
      input: {
        image: { kind: "image", mimeType: "image/png", data: "data:image/png;base64,IMG", width: 320, height: 240 },
        mask: { kind: "mask", mimeType: "image/png", data: "data:image/png;base64,MASK", width: 320, height: 240 },
      },
      options: {
        mode: "replace",
        guideMode: "inpaint",
        structuredContext: { mode: "relight", payload: "{\"lights\":[{\"intensity\":0.8}]}" },
      },
    };

    await provider.execute({ task });

    expect(invoke).toHaveBeenCalledWith("local_image_infer", {
      request: expect.objectContaining({
        family: "inpainting",
        inputImage: "data:image/png;base64,IMG",
        inputMask: "data:image/png;base64,MASK",
        referenceImages: [],
        operation: "replace",
        intensity: null,
        scaleFactor: null,
        guideMode: "inpaint",
        structuredContext: "{\"lights\":[{\"intensity\":0.8}]}",
        width: 320,
        height: 240,
      }),
    });
  });

  it("preserves enhancement semantics and computes upscale dimensions", async () => {
    const invoke = vi.fn(async () => ({ model: "upscaler.gguf", image: "data:image/png;base64,UPSCALED", mimeType: "image/png" }));
    const provider = createLocalAiProvider({ modelPath: "upscaler.gguf", invoke });
    const task: AiEnhancementTask = {
      id: "local-upscale-1",
      family: "enhancement",
      prompt: "upscale while preserving texture",
      input: {
        image: { kind: "image", mimeType: "image/png", data: "data:image/png;base64,SOURCE", width: 321, height: 241 },
        referenceImages: [
          { kind: "image", mimeType: "image/png", data: "data:image/png;base64,STYLE" },
        ],
      },
      options: { operation: "upscale", intensity: 0.75, scaleFactor: 2 },
    };

    const result = await provider.execute({ task });

    expect(invoke).toHaveBeenCalledWith("local_image_infer", {
      request: expect.objectContaining({
        family: "enhancement",
        inputImage: "data:image/png;base64,SOURCE",
        inputMask: null,
        referenceImages: ["data:image/png;base64,STYLE"],
        operation: "upscale",
        intensity: 0.75,
        scaleFactor: 2,
        guideMode: null,
        structuredContext: null,
        width: 642,
        height: 482,
      }),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected success");
    expect(result.artifacts[0]).toMatchObject({ width: 642, height: 482, purpose: "enhanced" });
  });

  it("preserves native Tauri rejection text", async () => {
    const invoke = vi.fn(async () => {
      throw "stable-diffusion.cpp failed: unknown argument --ip_adapter";
    });
    const provider = createLocalAiProvider({ modelPath: "model.gguf", invoke });
    const task: AiInpaintingTask = {
      id: "local-inpaint-error",
      family: "inpainting",
      prompt: "replace object",
      input: {
        image: { kind: "image", mimeType: "image/png", data: "data:image/png;base64,IMG" },
        mask: { kind: "mask", mimeType: "image/png", data: "data:image/png;base64,MASK" },
      },
    };

    const result = await provider.execute({ task });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.error.message).toBe("stable-diffusion.cpp failed: unknown argument --ip_adapter");
  });

  it("normalizes segmentation mask artifacts from local_ai_execute", async () => {
    const invoke = vi.fn(async () => ({
      model: "sam-local",
      artifacts: [{ kind: "mask", mimeType: "image/png", data: "data:image/png;base64,MASK", width: 640, height: 480, label: "subject" }],
      warnings: [],
    }));
    const provider = createLocalAiProvider({ invoke });
    const task: AiSegmentationTask = {
      id: "segment-1",
      family: "segmentation",
      prompt: "the foreground goblin",
      input: { image: { kind: "image", mimeType: "image/jpeg", data: "data:image/jpeg;base64,IMAGE", width: 640, height: 480 } },
      options: { mode: "subject" },
    };

    const result = await provider.execute({ task, preferredModel: "sam-local" });

    expect(invoke).toHaveBeenCalledWith("local_ai_execute", { request: {
      taskId: "segment-1",
      family: "segmentation",
      prompt: "the foreground goblin",
      preferredModel: "sam-local",
      inputImage: "data:image/jpeg;base64,IMAGE",
      inputMask: null,
      width: 640,
      height: 480,
      mode: "subject",
      schemaVersion: null,
    } });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected success");
    expect(result.artifacts).toEqual([{ kind: "mask", mimeType: "image/png", data: "data:image/png;base64,MASK", width: 640, height: 480, label: "subject" }]);
  });

  it("normalizes caption text artifacts from local_ai_execute", async () => {
    const invoke = vi.fn(async () => ({
      model: "caption-local",
      artifacts: [{ kind: "text", role: "caption", text: "A goblin holding a camera." }],
      warnings: [],
    }));
    const provider = createLocalAiProvider({ invoke });
    const task: AiCaptioningTask = {
      id: "caption-1",
      family: "captioning",
      input: { image: { kind: "image", mimeType: "image/png", data: "data:image/png;base64,IMAGE" } },
      options: { detail: "brief" },
    };

    const result = await provider.execute({ task });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected success");
    expect(result.artifacts).toEqual([{ kind: "text", role: "caption", text: "A goblin holding a camera." }]);
    expect(invoke).toHaveBeenCalledWith("local_ai_execute", { request: {
      taskId: "caption-1",
      family: "captioning",
      prompt: "",
      preferredModel: null,
      inputImage: "data:image/png;base64,IMAGE",
      inputMask: null,
      width: null,
      height: null,
      mode: "brief",
      schemaVersion: null,
    } });
  });

  it("normalizes text replacement JSON artifacts from local_ai_execute", async () => {
    const invoke = vi.fn(async () => ({
      model: "ocr-local",
      warnings: ["low confidence"],
      artifacts: [{
        kind: "json",
        role: "text-reconstruction",
        mimeType: "application/json",
        text: JSON.stringify({ schemaVersion: "1", blocks: [] }),
      }],
    }));
    const provider = createLocalAiProvider({ invoke });
    const task: AiTextReplacementTask = {
      id: "text-1",
      family: "text-replacement",
      prompt: "replace SALE with SOLD",
      input: {
        image: { kind: "image", mimeType: "image/png", data: "data:image/png;base64,IMAGE", width: 300, height: 200 },
        mask: { kind: "mask", mimeType: "image/png", data: "data:image/png;base64,MASK", width: 300, height: 200 },
      },
      options: { schemaVersion: "1" },
    };

    const result = await provider.execute({ task, preferredModel: "ocr-local" });

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("Expected success");
    expect(result.artifacts).toEqual([{
      kind: "json",
      role: "text-reconstruction",
      mimeType: "application/json",
      text: JSON.stringify({ schemaVersion: "1", blocks: [] }),
    }]);
    expect(result.warnings).toEqual(["low confidence"]);
    expect(invoke).toHaveBeenCalledWith("local_ai_execute", { request: expect.objectContaining({
      preferredModel: "ocr-local",
      inputMask: "data:image/png;base64,MASK",
      schemaVersion: "1",
    }) });
  });

  it.each([
    ["segmentation", { kind: "text", text: "not a mask" }],
    ["captioning", { kind: "mask", mimeType: "image/png", data: "data:image/png;base64,MASK", width: 1, height: 1 }],
    ["text-replacement", { kind: "json", role: "text-reconstruction", mimeType: "application/json" }],
  ] as const)("returns invalid_response for malformed %s artifacts", async (family, artifact) => {
    const provider = createLocalAiProvider({ invoke: async () => ({ artifacts: [artifact] }) });
    const image = { kind: "image" as const, mimeType: "image/png", data: "data:image/png;base64,IMAGE" };
    const mask = { kind: "mask" as const, mimeType: "image/png", data: "data:image/png;base64,MASK" };
    const task = family === "segmentation"
      ? { id: "bad-seg", family, input: { image } } satisfies AiSegmentationTask
      : family === "captioning"
        ? { id: "bad-caption", family, input: { image } } satisfies AiCaptioningTask
        : { id: "bad-text", family, prompt: "replace", input: { image, mask } } satisfies AiTextReplacementTask;

    const result = await provider.execute({ task });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.error.code).toBe("invalid_response");
    expect(result.error.message).toContain(family);
  });

  it("normalizes local_ai_execute command rejections", async () => {
    const provider = createLocalAiProvider({
      invoke: async () => Promise.reject({ code: "engineUnavailable", family: "captioning", model: "caption-local", message: "Caption model is not installed." }),
    });
    const task: AiCaptioningTask = {
      id: "caption-error",
      family: "captioning",
      input: { image: { kind: "image", mimeType: "image/png", data: "data:image/png;base64,IMAGE" } },
    };

    const result = await provider.execute({ task });

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.error).toMatchObject({ code: "provider_error", providerCode: "engineUnavailable", message: "Caption model is not installed.", retryable: false });
  });
});
