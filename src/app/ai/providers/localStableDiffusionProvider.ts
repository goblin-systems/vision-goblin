import { invoke as tauriInvoke } from "@tauri-apps/api/core";
import {
  createAiFailureResponse,
  createAiSuccessResponse,
  normalizeAiTaskError,
  type AiProviderAdapter,
  type AiProviderRequest,
  type AiProviderResponse,
} from "../contracts";
import type {
  AiArtifact,
  AiCaptioningTask,
  AiEnhancementTask,
  AiGenerationTask,
  AiImageArtifact,
  AiInpaintingTask,
  AiSegmentationTask,
  AiTask,
  AiTextReplacementTask,
} from "../types";
import { AI_TASK_FAMILIES } from "../types";
import type { LocalImageBackend } from "../config";
import { AI_LOCAL_PROVIDER_ID } from "../config";

export interface LocalAiProviderOptions {
  executablePath?: string;
  backend?: LocalImageBackend;
  modelPath?: string;
  vaePath?: string;
  textEncoderPath?: string;
  clipLPath?: string;
  t5xxlPath?: string;
  imageEncoderPath?: string;
  imageAdapterPath?: string;
  extraArgs?: string;
  invoke?: LocalAiInvoke;
}

export interface LocalImageInferRequest {
  taskId: string;
  family: "generation" | "inpainting" | "enhancement";
  prompt: string;
  executablePath?: string | null;
  backend?: LocalImageBackend;
  modelPath?: string | null;
  vaePath?: string | null;
  textEncoderPath?: string | null;
  clipLPath?: string | null;
  t5xxlPath?: string | null;
  imageEncoderPath?: string | null;
  imageAdapterPath?: string | null;
  extraArgs?: string | null;
  inputImage?: string | null;
  inputMask?: string | null;
  width?: number | null;
  height?: number | null;
  referenceImages: string[];
  operation: string | null;
  intensity: number | null;
  scaleFactor: number | null;
  guideMode: string | null;
  structuredContext: string | null;
}

export interface LocalImageInferResponse {
  model: string;
  image: string;
  mimeType: string;
  width?: number;
  height?: number;
  warnings?: string[];
}

export type LocalAiInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export interface LocalAiExecuteRequest {
  taskId: string;
  family: "segmentation" | "captioning" | "text-replacement";
  prompt: string;
  preferredModel: string | null;
  inputImage: string | null;
  inputMask: string | null;
  width: number | null;
  height: number | null;
  mode: string | null;
  schemaVersion: string | null;
}

export type LocalAiExecuteArtifactDto =
  | { kind: "mask"; mimeType: string; data: string; width: number; height: number; label?: string }
  | { kind: "text"; role: "caption" | "message"; text: string }
  | { kind: "json"; role: "text-reconstruction" | "structured-output"; mimeType: "application/json"; text: string };

export interface LocalAiExecuteResponse {
  model: string;
  artifacts: LocalAiExecuteArtifactDto[];
  warnings: string[];
}

export function createLocalAiProvider(options: LocalAiProviderOptions = {}): AiProviderAdapter {
  const invoke = options.invoke ?? tauriInvoke;

  return {
    id: AI_LOCAL_PROVIDER_ID,
    displayName: "Local AI",
    supportedFamilies: AI_TASK_FAMILIES,
    async execute<TTask extends AiTask>(request: AiProviderRequest<TTask>): Promise<AiProviderResponse<TTask>> {
      if (request.task.family === "generation") {
        return executeLocalImageTask(invoke, options, request as AiProviderRequest<AiGenerationTask>) as Promise<AiProviderResponse<TTask>>;
      }
      if (request.task.family === "inpainting") {
        return executeLocalImageTask(invoke, options, request as AiProviderRequest<AiInpaintingTask>) as Promise<AiProviderResponse<TTask>>;
      }
      if (request.task.family === "enhancement") {
        return executeLocalImageTask(invoke, options, request as AiProviderRequest<AiEnhancementTask>) as Promise<AiProviderResponse<TTask>>;
      }
      return executeCompositeLocalTask(
        invoke,
        request as AiProviderRequest<AiSegmentationTask | AiCaptioningTask | AiTextReplacementTask>,
      ) as Promise<AiProviderResponse<TTask>>;
    },
  };
}

async function executeLocalImageTask(
  invoke: LocalAiInvoke,
  options: LocalAiProviderOptions,
  request: AiProviderRequest<AiGenerationTask | AiInpaintingTask | AiEnhancementTask>,
): Promise<AiProviderResponse<typeof request.task>> {
  try {
    const inferRequest = buildInferRequest(options, request);
    const result = await invoke("local_image_infer", { request: inferRequest }) as LocalImageInferResponse;
    const artifact: AiImageArtifact = {
      kind: "image",
      mimeType: result.mimeType || "image/png",
      data: result.image,
      width: result.width ?? inferRequest.width ?? undefined,
      height: result.height ?? inferRequest.height ?? undefined,
      purpose: request.task.family === "inpainting" ? "inpainted" : request.task.family === "enhancement" ? "enhanced" : "generated",
    };

    return createAiSuccessResponse(request, {
      providerId: AI_LOCAL_PROVIDER_ID,
      model: result.model,
      artifacts: [artifact],
      warnings: result.warnings,
    });
  } catch (error) {
    return createAiFailureResponse(request, {
      providerId: AI_LOCAL_PROVIDER_ID,
      error: normalizeAiTaskError(normalizeNativeInvokeError(error), {
        code: "provider_error",
        retryable: false,
      }),
    });
  }
}

function normalizeNativeInvokeError(error: unknown): unknown {
  if (typeof error === "string") {
    return new Error(error);
  }
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return new Error(error.message);
  }
  return error;
}

function buildInferRequest(
  options: LocalAiProviderOptions,
  request: AiProviderRequest<AiGenerationTask | AiInpaintingTask | AiEnhancementTask>,
): LocalImageInferRequest {
  const modelPath = request.preferredModel?.trim() || options.modelPath?.trim() || null;
  const base = {
    taskId: request.task.id,
    family: request.task.family,
    prompt: request.task.prompt?.trim() || defaultPromptFor(request.task.family),
    executablePath: options.executablePath?.trim() || null,
    backend: options.backend ?? "auto",
    modelPath,
    vaePath: options.vaePath?.trim() || null,
    textEncoderPath: options.textEncoderPath?.trim() || null,
    clipLPath: options.clipLPath?.trim() || null,
    t5xxlPath: options.t5xxlPath?.trim() || null,
    imageEncoderPath: options.imageEncoderPath?.trim() || null,
    imageAdapterPath: options.imageAdapterPath?.trim() || null,
    extraArgs: options.extraArgs?.trim() || null,
    inputImage: null,
    inputMask: null,
    referenceImages: [],
    operation: null,
    intensity: null,
    scaleFactor: null,
    guideMode: null,
    structuredContext: null,
  };

  if (request.task.family === "generation") {
    return {
      ...base,
      family: "generation",
      referenceImages: request.task.input?.referenceImages?.map((image) => image.data) ?? [],
      width: request.task.options?.width ?? null,
      height: request.task.options?.height ?? null,
    };
  }
  if (request.task.family === "inpainting") {
    return {
      ...base,
      family: "inpainting",
      inputImage: request.task.input.image.data,
      inputMask: request.task.input.mask.data,
      operation: request.task.options?.mode ?? null,
      guideMode: request.task.options?.guideMode ?? null,
      structuredContext: request.task.options?.structuredContext?.payload ?? null,
      width: request.task.input.image.width ?? null,
      height: request.task.input.image.height ?? null,
    };
  }
  const operation = request.task.options?.operation ?? null;
  const scaleFactor = request.task.options?.scaleFactor ?? null;
  const dimensions = enhancementDimensions(
    request.task.input.image.width,
    request.task.input.image.height,
    operation,
    scaleFactor,
  );
  return {
    ...base,
    family: "enhancement",
    inputImage: request.task.input.image.data,
    referenceImages: request.task.input.referenceImages?.map((image) => image.data) ?? [],
    operation,
    intensity: request.task.options?.intensity ?? null,
    scaleFactor,
    width: dimensions.width,
    height: dimensions.height,
  };
}

function enhancementDimensions(
  width: number | undefined,
  height: number | undefined,
  operation: string | null,
  scaleFactor: number | null,
): { width: number | null; height: number | null } {
  const shouldScale = operation === "upscale"
    && typeof scaleFactor === "number"
    && Number.isFinite(scaleFactor)
    && scaleFactor > 0;
  return {
    width: width === undefined ? null : shouldScale ? Math.round(width * scaleFactor) : width,
    height: height === undefined ? null : shouldScale ? Math.round(height * scaleFactor) : height,
  };
}

async function executeCompositeLocalTask(
  invoke: LocalAiInvoke,
  request: AiProviderRequest<AiSegmentationTask | AiCaptioningTask | AiTextReplacementTask>,
): Promise<AiProviderResponse<typeof request.task>> {
  try {
    const result = asLocalAiExecuteResponse(await invoke("local_ai_execute", { request: buildLocalAiExecuteRequest(request) }));
    const artifacts = normalizeCompositeArtifacts(request.task.family, result.artifacts);
    return createAiSuccessResponse(request, {
      providerId: AI_LOCAL_PROVIDER_ID,
      model: result.model,
      artifacts,
      warnings: normalizeWarnings(result.warnings),
    });
  } catch (error) {
    return createAiFailureResponse(request, {
      providerId: AI_LOCAL_PROVIDER_ID,
      error: normalizeAiTaskError(normalizeNativeInvokeError(error), {
        code: error instanceof InvalidLocalAiResponseError ? "invalid_response" : "provider_error",
        providerCode: nativeProviderCode(error),
        retryable: false,
      }),
    });
  }
}

function buildLocalAiExecuteRequest(
  request: AiProviderRequest<AiSegmentationTask | AiCaptioningTask | AiTextReplacementTask>,
): LocalAiExecuteRequest {
  const task = request.task;
  return {
    taskId: task.id,
    family: task.family,
    prompt: task.prompt?.trim() ?? "",
    preferredModel: request.preferredModel?.trim() || null,
    inputImage: task.input.image.data,
    inputMask: task.family === "text-replacement" ? task.input.mask.data : null,
    width: task.input.image.width ?? null,
    height: task.input.image.height ?? null,
    mode: task.family === "segmentation"
      ? task.options?.mode ?? null
      : task.family === "captioning"
        ? task.options?.detail ?? null
        : null,
    schemaVersion: task.family === "text-replacement" ? task.options?.schemaVersion?.trim() || null : null,
  };
}

function asLocalAiExecuteResponse(value: unknown): LocalAiExecuteResponse {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new InvalidLocalAiResponseError("Local AI returned a non-object response.");
  }
  return value as LocalAiExecuteResponse;
}

function normalizeCompositeArtifacts(
  family: LocalAiExecuteRequest["family"],
  artifacts: LocalAiExecuteResponse["artifacts"],
): AiArtifact[] {
  if (!Array.isArray(artifacts) || artifacts.length === 0) {
    throw new InvalidLocalAiResponseError(`Local AI returned no valid artifacts for ${family}.`);
  }

  if (family === "segmentation") {
    if (!artifacts.every(isMaskArtifactDto)) {
      throw new InvalidLocalAiResponseError("Local AI returned an invalid segmentation artifact.");
    }
    return artifacts.map((artifact) => ({
      kind: "mask",
      mimeType: artifact.mimeType,
      data: artifact.data,
      width: artifact.width,
      height: artifact.height,
      label: artifact.label,
    }));
  }
  if (family === "captioning") {
    if (!artifacts.every(isTextArtifactDto)) {
      throw new InvalidLocalAiResponseError("Local AI returned an invalid captioning artifact.");
    }
    return artifacts.map((artifact) => ({ kind: "text", role: artifact.role, text: artifact.text }));
  }
  if (!artifacts.every(isJsonArtifactDto)) {
    throw new InvalidLocalAiResponseError("Local AI returned an invalid text-replacement artifact.");
  }
  return artifacts.map((artifact) => ({
    kind: "json",
    role: artifact.role,
    mimeType: artifact.mimeType,
    text: artifact.text,
  }));
}

function isMaskArtifactDto(value: LocalAiExecuteArtifactDto): value is Extract<LocalAiExecuteArtifactDto, { kind: "mask" }> {
  return value?.kind === "mask"
    && typeof value.mimeType === "string"
    && typeof value.data === "string"
    && typeof value.width === "number"
    && typeof value.height === "number";
}

function isTextArtifactDto(value: LocalAiExecuteArtifactDto): value is Extract<LocalAiExecuteArtifactDto, { kind: "text" }> {
  return value?.kind === "text"
    && (value.role === "caption" || value.role === "message")
    && typeof value.text === "string";
}

function isJsonArtifactDto(value: LocalAiExecuteArtifactDto): value is Extract<LocalAiExecuteArtifactDto, { kind: "json" }> {
  return value?.kind === "json"
    && (value.role === "text-reconstruction" || value.role === "structured-output")
    && value.mimeType === "application/json"
    && typeof value.text === "string";
}

function normalizeWarnings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((warning): warning is string => typeof warning === "string") : [];
}

function nativeProviderCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object" || !("code" in error)) {
    return undefined;
  }
  return typeof error.code === "string" ? error.code : undefined;
}

class InvalidLocalAiResponseError extends Error {}

/** @deprecated Use createLocalAiProvider. */
export const createLocalStableDiffusionProvider = createLocalAiProvider;
/** @deprecated Use LocalAiProviderOptions. */
export type LocalStableDiffusionProviderOptions = LocalAiProviderOptions;
/** @deprecated Use LocalAiInvoke. */
export type LocalStableDiffusionInvoke = LocalAiInvoke;

function defaultPromptFor(family: AiTask["family"]): string {
  if (family === "enhancement") {
    return "enhance image quality, preserve composition";
  }
  return "high quality image";
}
