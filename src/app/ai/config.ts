import { AI_TASK_FAMILIES, type AiTaskFamily } from "./types";

export const AI_LOCAL_PROVIDER_ID = "local-ai" as const;
export const AI_LOCAL_IMAGE_PROVIDER_ID = AI_LOCAL_PROVIDER_ID;
const LEGACY_LOCAL_PROVIDER_ID = "local-stable-diffusion-cpp" as const;
export const AI_PROVIDER_IDS = ["openai-compatible", "gemini", AI_LOCAL_IMAGE_PROVIDER_ID] as const;

export type AiProviderId = typeof AI_PROVIDER_IDS[number];
export const LOCAL_IMAGE_BACKENDS = ["auto", "vulkan", "cuda", "rocm", "metal", "cpu"] as const;
export type LocalImageBackend = typeof LOCAL_IMAGE_BACKENDS[number];

export interface AiProviderPreferences {
  enabled: boolean;
  endpoint: string;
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
}

export interface AiTaskRoutePreferences {
  primaryProviderId: AiProviderId;
  fallbackProviderIds: AiProviderId[];
  preferredModel: string;
  preferredModels: Record<AiProviderId, string>;
}

export interface AiSettings {
  showEstimatedCosts: boolean;
  providers: Record<AiProviderId, AiProviderPreferences>;
  routing: Record<AiTaskFamily, AiTaskRoutePreferences>;
}

const DEFAULT_PROVIDER_SETTINGS: Record<AiProviderId, AiProviderPreferences> = {
  "openai-compatible": {
    enabled: false,
    endpoint: "https://api.openai.com/v1",
  },
  gemini: {
    enabled: false,
    endpoint: "https://generativelanguage.googleapis.com/v1beta/openai",
  },
  "local-ai": {
    enabled: false,
    endpoint: "",
    executablePath: "",
    backend: "auto",
    modelPath: "",
    vaePath: "",
    textEncoderPath: "",
    clipLPath: "",
    t5xxlPath: "",
    imageEncoderPath: "",
    imageAdapterPath: "",
    extraArgs: "",
  },
};

export const DEFAULT_AI_SETTINGS: AiSettings = {
  showEstimatedCosts: true,
  providers: cloneProviderSettings(DEFAULT_PROVIDER_SETTINGS),
  routing: AI_TASK_FAMILIES.reduce<Record<AiTaskFamily, AiTaskRoutePreferences>>((acc, family) => {
    const primaryProviderId = family === "text-replacement" ? "gemini" : "openai-compatible";
    const preferredModel = defaultModelForFamily(family);
    acc[family] = {
      primaryProviderId,
      fallbackProviderIds: [],
      preferredModel,
      preferredModels: {
        "openai-compatible": primaryProviderId === "openai-compatible" ? preferredModel : "",
        gemini: primaryProviderId === "gemini" ? preferredModel : "",
        "local-ai": "",
      },
    };
    return acc;
  }, {} as Record<AiTaskFamily, AiTaskRoutePreferences>),
};

export function cloneAiSettings(settings: AiSettings): AiSettings {
  return {
    showEstimatedCosts: settings.showEstimatedCosts,
    providers: cloneProviderSettings(settings.providers),
    routing: AI_TASK_FAMILIES.reduce<Record<AiTaskFamily, AiTaskRoutePreferences>>((acc, family) => {
      const route = settings.routing[family];
      acc[family] = {
        primaryProviderId: route.primaryProviderId,
        fallbackProviderIds: [...route.fallbackProviderIds],
        preferredModel: route.preferredModel,
        preferredModels: { ...route.preferredModels },
      };
      return acc;
    }, {} as Record<AiTaskFamily, AiTaskRoutePreferences>),
  };
}

export function normalizeAiSettings(value: unknown): AiSettings {
  const next = cloneAiSettings(DEFAULT_AI_SETTINGS);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return next;
  }

  const candidate = value as Partial<AiSettings> & {
    providers?: Record<string, Partial<AiProviderPreferences> | undefined>;
    routing?: Partial<Record<AiTaskFamily, Partial<AiTaskRoutePreferences> & {
      primaryProviderId?: unknown;
      fallbackProviderIds?: unknown[];
      preferredModels?: Record<string, unknown>;
    }>>;
  };

  if (typeof candidate.showEstimatedCosts === "boolean") {
    next.showEstimatedCosts = candidate.showEstimatedCosts;
  }

  for (const providerId of AI_PROVIDER_IDS) {
    const storedProvider = candidate.providers?.[providerId]
      ?? (providerId === AI_LOCAL_PROVIDER_ID ? candidate.providers?.[LEGACY_LOCAL_PROVIDER_ID] : undefined);
    if (!storedProvider || typeof storedProvider !== "object") {
      continue;
    }
    if (typeof storedProvider.enabled === "boolean") {
      next.providers[providerId].enabled = storedProvider.enabled;
    }
    if (typeof storedProvider.endpoint === "string") {
      next.providers[providerId].endpoint = storedProvider.endpoint.trim();
    }
    for (const key of ["executablePath", "modelPath", "vaePath", "textEncoderPath", "clipLPath", "t5xxlPath", "imageEncoderPath", "imageAdapterPath", "extraArgs"] as const) {
      if (typeof storedProvider[key] === "string") {
        next.providers[providerId][key] = storedProvider[key]?.trim();
      }
    }
    if (isLocalImageBackend(storedProvider.backend)) {
      next.providers[providerId].backend = storedProvider.backend;
    }
  }

  for (const family of AI_TASK_FAMILIES) {
    const storedRoute = candidate.routing?.[family];
    if (!storedRoute || typeof storedRoute !== "object") {
      continue;
    }
    const storedPrimaryProviderId = migrateProviderId(storedRoute.primaryProviderId);
    if (storedPrimaryProviderId) {
      next.routing[family].primaryProviderId = storedPrimaryProviderId;
    }
    if (Array.isArray(storedRoute.fallbackProviderIds)) {
      next.routing[family].fallbackProviderIds = dedupeProviderIds(storedRoute.fallbackProviderIds.map(migrateProviderId)).filter(
        (providerId) => providerId !== next.routing[family].primaryProviderId,
      );
    }
    if (typeof storedRoute.preferredModel === "string") {
      next.routing[family].preferredModel = storedRoute.preferredModel.trim();
    }
    const storedPreferredModels = storedRoute.preferredModels;
    if (storedPreferredModels && typeof storedPreferredModels === "object") {
      for (const providerId of AI_PROVIDER_IDS) {
        if (typeof storedPreferredModels[providerId] === "string") {
          next.routing[family].preferredModels[providerId] = storedPreferredModels[providerId].trim();
        }
      }
      if (typeof storedPreferredModels[LEGACY_LOCAL_PROVIDER_ID] === "string"
        && typeof storedPreferredModels[AI_LOCAL_PROVIDER_ID] !== "string") {
        next.routing[family].preferredModels[AI_LOCAL_PROVIDER_ID] = storedPreferredModels[LEGACY_LOCAL_PROVIDER_ID].trim();
      }
      const activeStoredModel = storedPreferredModels[next.routing[family].primaryProviderId]
        ?? (next.routing[family].primaryProviderId === AI_LOCAL_PROVIDER_ID
          ? storedPreferredModels[LEGACY_LOCAL_PROVIDER_ID]
          : undefined);
      if (typeof activeStoredModel === "string") {
        next.routing[family].preferredModel = activeStoredModel.trim();
      }
    } else {
      next.routing[family].preferredModels[next.routing[family].primaryProviderId] = next.routing[family].preferredModel;
    }
  }

  // Migrate persisted settings that still reference the removed "stub-local" provider.
  for (const family of AI_TASK_FAMILIES) {
    if ((next.routing[family].primaryProviderId as string) === "stub-local") {
      next.routing[family].primaryProviderId = "openai-compatible";
    }
    next.routing[family].fallbackProviderIds = next.routing[family].fallbackProviderIds.filter(
      (id) => (id as string) !== "stub-local",
    );
  }

  // Also clear stub model names from preferredModel.
  for (const family of AI_TASK_FAMILIES) {
    if (next.routing[family].preferredModel.startsWith("stub-")) {
      next.routing[family].preferredModel = defaultModelForFamily(family);
    }
  }

  return next;
}

export function isAiProviderId(value: unknown): value is AiProviderId {
  return typeof value === "string" && AI_PROVIDER_IDS.includes(value as AiProviderId);
}

export function defaultModelForFamily(family: AiTaskFamily): string {
  switch (family) {
    case "generation":
      return "gpt-image-1";
    case "inpainting":
    case "enhancement":
      return "gpt-4o";
    case "segmentation":
    case "captioning":
      return "gpt-4.1-mini";
    case "text-replacement":
      return "";
    default:
      return "gpt-4.1-mini";
  }
}

function cloneProviderSettings(settings: Record<AiProviderId, AiProviderPreferences>): Record<AiProviderId, AiProviderPreferences> {
  return {
    "openai-compatible": { ...settings["openai-compatible"] },
    gemini: { ...settings["gemini"] },
    "local-ai": { ...settings["local-ai"] },
  };
}

export function isLocalImageBackend(value: unknown): value is LocalImageBackend {
  return typeof value === "string" && LOCAL_IMAGE_BACKENDS.includes(value as LocalImageBackend);
}

function dedupeProviderIds(values: unknown[]): AiProviderId[] {
  const next: AiProviderId[] = [];
  for (const value of values) {
    if (!isAiProviderId(value) || next.includes(value)) {
      continue;
    }
    next.push(value);
  }
  return next;
}

function migrateProviderId(value: unknown): AiProviderId | undefined {
  if (value === LEGACY_LOCAL_PROVIDER_ID) {
    return AI_LOCAL_PROVIDER_ID;
  }
  return isAiProviderId(value) ? value : undefined;
}
