import type { AiProviderId, AiSettings } from "./config";
import type { AiTaskFamily } from "./types";
import { classifyOpenAiModel, getOpenAiModelDisplayName } from "./modelHints";
import { listLocalImageModels, type LocalImageModelsInvoke } from "./localImageModels";
import { getLocalAiCapabilities, type LocalAiCapabilityStatus } from "./localCapabilityPacks";

const GEMINI_IMAGE_MODEL_CAPABILITIES = ["segmentation", "inpainting", "enhancement", "generation", "captioning", "text-replacement"] as const;
const LOCAL_DIFFUSION_MODEL_CAPABILITIES = ["inpainting", "enhancement", "generation"] as const;

// ─── Public types ──────────────────────────────────────────────────────

export interface DiscoveredModel {
  id: string;
  displayName: string;
  providerId: AiProviderId;
  capabilities: readonly AiTaskFamily[];
}

export interface ModelDiscoveryResult {
  ok: boolean;
  providerId: AiProviderId;
  models: DiscoveredModel[];
  error?: string;
  fetchedAt: string;
}

export interface ModelDiscoveryService {
  /** Fetch models for a specific provider; uses session cache if available. */
  discoverModels(providerId: AiProviderId, signal?: AbortSignal): Promise<ModelDiscoveryResult>;
  /** Get cached models for a provider, or null if not yet fetched. */
  getCachedModels(providerId: AiProviderId): ModelDiscoveryResult | null;
  /** Get cached models for a provider filtered by task family capability. */
  getModelsForFamily(providerId: AiProviderId, family: AiTaskFamily): DiscoveredModel[];
  /** Clear the cache for one or all providers. */
  clearCache(providerId?: AiProviderId): void;
}

// ─── Factory options ───────────────────────────────────────────────────

interface RuntimeFetchResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

type RuntimeFetch = (input: string, init?: RequestInit) => Promise<RuntimeFetchResponse>;

type LogLevel = "INFO" | "WARN" | "ERROR";

export interface ModelDiscoveryOptions {
  getSettings: () => AiSettings;
  getProviderSecret: (providerId: AiProviderId) => Promise<string | null>;
  fetch?: RuntimeFetch;
  localModelsInvoke?: LocalImageModelsInvoke;
  log?: (message: string, level?: LogLevel) => void;
}

// ─── Factory ───────────────────────────────────────────────────────────

export function createModelDiscoveryService(options: ModelDiscoveryOptions): ModelDiscoveryService {
  const fetchImpl = options.fetch ?? defaultFetch;
  const log = options.log;
  const cache = new Map<AiProviderId, ModelDiscoveryResult>();

  return {
    async discoverModels(providerId, signal) {
      const cached = cache.get(providerId);
      if (cached) {
        return cached;
      }

      const settings = options.getSettings();
      const providerSettings = settings.providers[providerId];

      if (!providerSettings.enabled) {
        const result = failureResult(providerId, `Provider "${providerId}" is not enabled.`);
        log?.(`Model discovery skipped for ${providerId}: provider not enabled.`, "WARN");
        return result;
      }

      if (providerId === "local-ai") {
        const result = await discoverLocalImageModels(providerId, options.localModelsInvoke);
        cache.set(providerId, result);
        log?.(`Local image model discovery: found ${result.models.length} models.`, "INFO");
        return result;
      }

      const endpoint = providerSettings.endpoint.trim();
      if (!endpoint) {
        const result = failureResult(providerId, `No endpoint configured for provider "${providerId}".`);
        log?.(`Model discovery skipped for ${providerId}: no endpoint configured.`, "WARN");
        return result;
      }

      let secret: string | null;
      try {
        secret = await options.getProviderSecret(providerId);
      } catch (error) {
        const message = `Failed to read API key for provider "${providerId}".`;
        log?.(`Model discovery failed for ${providerId}: ${toErrorMessage(error)}`, "ERROR");
        return failureResult(providerId, message);
      }

      if (!hasSecret(secret)) {
        const message = `No API key stored for provider "${providerId}".`;
        log?.(`Model discovery skipped for ${providerId}: no API key.`, "WARN");
        return failureResult(providerId, message);
      }

      try {
        const result = providerId === "gemini"
          ? await fetchGeminiModels(endpoint, secret, providerId, fetchImpl, signal)
          : await fetchOpenAiModels(endpoint, secret, providerId, fetchImpl, signal);

        if (result.ok) {
          cache.set(providerId, result);
          log?.(`Model discovery for ${providerId}: found ${result.models.length} models.`, "INFO");
        } else {
          log?.(`Model discovery failed for ${providerId}: ${result.error}`, "WARN");
        }
        return result;
      } catch (error) {
        const message = `Model discovery failed for "${providerId}": ${toErrorMessage(error)}`;
        log?.(`Model discovery error for ${providerId}: ${toErrorMessage(error)}`, "ERROR");
        return failureResult(providerId, message);
      }
    },

    getCachedModels(providerId) {
      return cache.get(providerId) ?? null;
    },

    getModelsForFamily(providerId, family) {
      const cached = cache.get(providerId);
      if (!cached || !cached.ok) {
        return [];
      }
      return cached.models.filter((model) => model.capabilities.includes(family));
    },

    clearCache(providerId) {
      if (providerId) {
        cache.delete(providerId);
      } else {
        cache.clear();
      }
    },
  };
}

// ─── OpenAI-compatible fetching ────────────────────────────────────────

interface OpenAiModelEntry {
  id: string;
  object?: string;
  created?: number;
  owned_by?: string;
}

interface OpenAiModelsResponse {
  data: OpenAiModelEntry[];
}

async function fetchOpenAiModels(
  endpoint: string,
  apiKey: string,
  providerId: AiProviderId,
  fetchImpl: RuntimeFetch,
  signal?: AbortSignal,
): Promise<ModelDiscoveryResult> {
  const url = `${endpoint.replace(/\/$/, "")}/models`;
  const response = await fetchImpl(url, {
    method: "GET",
    signal,
    headers: {
      Authorization: `Bearer ${apiKey}`,
    },
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const message = extractErrorMessage(payload, response.status);
    return failureResult(providerId, message);
  }

  const payload = (await response.json()) as OpenAiModelsResponse;
  const entries = Array.isArray(payload.data) ? payload.data : [];

  const models: DiscoveredModel[] = normalizeDiscoveredModels(entries.map((entry) => ({
    id: entry.id,
    displayName: getOpenAiModelDisplayName(entry.id),
    providerId,
    capabilities: classifyOpenAiModel(entry.id),
  })));

  return {
    ok: true,
    providerId,
    models,
    fetchedAt: new Date().toISOString(),
  };
}

// ─── Gemini fetching ───────────────────────────────────────────────────

interface GeminiModelEntry {
  name: string;
  displayName?: string;
  supportedGenerationMethods?: string[];
}

interface GeminiModelsResponse {
  models: GeminiModelEntry[];
}

async function fetchGeminiModels(
  endpoint: string,
  apiKey: string,
  providerId: AiProviderId,
  fetchImpl: RuntimeFetch,
  signal?: AbortSignal,
): Promise<ModelDiscoveryResult> {
  const baseUrl = stripGeminiOpenAiSuffix(endpoint);
  const url = `${baseUrl}/models`;
  const response = await fetchImpl(url, {
    method: "GET",
    signal,
    headers: {
      "x-goog-api-key": apiKey,
    },
  });

  if (!response.ok) {
    const payload = await response.json().catch(() => ({}));
    const message = extractErrorMessage(payload, response.status);
    return failureResult(providerId, message);
  }

  const payload = (await response.json()) as GeminiModelsResponse;
  const entries = Array.isArray(payload.models) ? payload.models : [];

  const models: DiscoveredModel[] = normalizeDiscoveredModels(entries.map((entry) => {
    const id = stripGeminiModelPrefix(entry.name);
    return {
      id,
      displayName: entry.displayName ?? id,
      providerId,
      capabilities: classifyGeminiModel(id, entry.displayName, entry.supportedGenerationMethods ?? []),
    };
  }));

  return {
    ok: true,
    providerId,
    models,
    fetchedAt: new Date().toISOString(),
  };
}

function classifyGeminiModel(id: string, displayName: string | undefined, methods: string[]): readonly AiTaskFamily[] {
  const hasGenerateContent = methods.includes("generateContent");
  const hasGenerateImages = methods.includes("generateImages");
  const hasPredict = methods.includes("predict");
  const hasImageOutput = isGeminiImageOutputModel(id, displayName);
  const isImageModel = hasGenerateImages || (hasImageOutput && (hasGenerateContent || hasPredict));

  if (!isImageModel) {
    return [];
  }

  return GEMINI_IMAGE_MODEL_CAPABILITIES;
}

async function discoverLocalImageModels(providerId: AiProviderId, invoke?: LocalImageModelsInvoke): Promise<ModelDiscoveryResult> {
  const [imageModels, capabilities] = await Promise.all([
    listLocalImageModels(invoke).catch(() => []),
    getLocalAiCapabilities(invoke).catch(() => []),
  ]);
  const diffusionModels: DiscoveredModel[] = imageModels
    .filter((model) => model.kind === "diffusion-model" && model.installed && !!model.path)
    .map((model) => ({
      id: model.path ?? model.id,
      displayName: `${model.label} (local)`,
      providerId,
      capabilities: LOCAL_DIFFUSION_MODEL_CAPABILITIES,
    }));

  return {
    ok: true,
    providerId,
    models: normalizeDiscoveredModels([...diffusionModels, ...capabilityModels(capabilities, providerId)]),
    fetchedAt: new Date().toISOString(),
  };
}

function capabilityModels(statuses: LocalAiCapabilityStatus[], providerId: AiProviderId): DiscoveredModel[] {
  const byPreferenceId = new Map<string, Omit<DiscoveredModel, "capabilities"> & { capabilities: AiTaskFamily[] }>();
  for (const status of statuses) {
    if (!status.ready || !status.model) continue;
    const preferenceId = status.installedPackId?.trim() || status.model.trim();
    if (!preferenceId) continue;
    const existing = byPreferenceId.get(preferenceId);
    if (existing) {
      if (!existing.capabilities.includes(status.family)) {
        existing.capabilities = [...existing.capabilities, status.family];
      }
      continue;
    }
    byPreferenceId.set(preferenceId, {
      id: preferenceId,
      displayName: `${status.model} (local)`,
      providerId,
      capabilities: [status.family],
    });
  }
  return [...byPreferenceId.values()];
}

function isGeminiImageOutputModel(id: string, displayName: string | undefined): boolean {
  const haystack = `${id} ${displayName ?? ""}`.toLowerCase();
  return /(?:^|[-\s])image(?:$|[-\s])/.test(haystack)
    || haystack.includes("imagen")
    || haystack.includes("banana");
}

/**
 * Strip the `/openai` suffix from the Gemini OAI-compatible endpoint
 * to get the native Gemini API base URL.
 *
 * Example: `https://generativelanguage.googleapis.com/v1beta/openai`
 *       → `https://generativelanguage.googleapis.com/v1beta`
 */
function stripGeminiOpenAiSuffix(endpoint: string): string {
  return endpoint.replace(/\/openai\/?$/, "");
}

/** Strip the `models/` prefix from Gemini model names. */
function stripGeminiModelPrefix(name: string): string {
  return name.replace(/^models\//, "");
}

// ─── Shared helpers ────────────────────────────────────────────────────

function normalizeDiscoveredModels(models: DiscoveredModel[]): DiscoveredModel[] {
  const byId = new Map<string, DiscoveredModel>();
  for (const model of models) {
    if (!model.id || model.capabilities.length === 0 || byId.has(model.id)) {
      continue;
    }
    byId.set(model.id, model);
  }

  const uniqueModels = Array.from(byId.values());
  const displayNameCounts = new Map<string, number>();
  for (const model of uniqueModels) {
    displayNameCounts.set(model.displayName, (displayNameCounts.get(model.displayName) ?? 0) + 1);
  }

  return uniqueModels.map((model) => {
    if ((displayNameCounts.get(model.displayName) ?? 0) <= 1 || model.displayName.includes(model.id)) {
      return model;
    }
    return {
      ...model,
      displayName: `${model.displayName} (${model.id})`,
    };
  });
}

function failureResult(providerId: AiProviderId, error: string): ModelDiscoveryResult {
  return {
    ok: false,
    providerId,
    models: [],
    error,
    fetchedAt: new Date().toISOString(),
  };
}

function extractErrorMessage(payload: unknown, status: number): string {
  if (payload && typeof payload === "object") {
    const error = (payload as { error?: { message?: string } }).error;
    if (error?.message) {
      return error.message;
    }
  }
  return `Provider request failed with status ${status}.`;
}

function hasSecret(secret: string | null): secret is string {
  return typeof secret === "string" && secret.trim().length > 0;
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function defaultFetch(input: string, init?: RequestInit): Promise<RuntimeFetchResponse> {
  return fetch(input, init);
}
