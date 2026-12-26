import { invoke as tauriInvoke } from "@tauri-apps/api/core";

export type LocalImageModelKind = "diffusion-model" | "vae" | "text-encoder" | "clip-l" | "t5xxl" | "image-encoder" | "image-adapter";

export interface LocalImageModelInfo {
  id: string;
  kind: LocalImageModelKind;
  label: string;
  repo: string | null;
  file: string | null;
  approxSizeBytes: number | null;
  installed: boolean;
  path: string | null;
  source: string;
}

export interface LocalImageModelDownloadRequest {
  id: string;
  repo?: string | null;
  file?: string | null;
  kind?: LocalImageModelKind | null;
}

export interface LocalImageDownloadProgress {
  id: string;
  downloaded: number;
  total: number | null;
  status: "downloading" | "done" | "error" | "cancelled";
  error: string | null;
  path: string | null;
}

export const DEFAULT_LOCAL_IMAGE_MODELS: LocalImageModelInfo[] = [
  {
    id: "z-image-turbo-gguf",
    kind: "diffusion-model",
    label: "Z-Image Turbo GGUF",
    repo: "leejet/Z-Image-Turbo-GGUF",
    file: null,
    approxSizeBytes: null,
    installed: false,
    path: null,
    source: "registry",
  },
  {
    id: "flux-2-klein-4b-gguf",
    kind: "diffusion-model",
    label: "FLUX.2 klein 4B GGUF",
    repo: "leejet/FLUX.2-klein-4B-GGUF",
    file: null,
    approxSizeBytes: null,
    installed: false,
    path: null,
    source: "registry",
  },
  {
    id: "qwen-image-gguf",
    kind: "diffusion-model",
    label: "Qwen Image GGUF",
    repo: "QuantStack/Qwen-Image-GGUF",
    file: null,
    approxSizeBytes: null,
    installed: false,
    path: null,
    source: "registry",
  },
  {
    id: "z-image-turbo-vae-gguf",
    kind: "vae",
    label: "Z-Image Turbo VAE GGUF",
    repo: "leejet/Z-Image-Turbo-GGUF",
    file: null,
    approxSizeBytes: null,
    installed: false,
    path: null,
    source: "registry",
  },
  {
    id: "flux-2-klein-clip-l-gguf",
    kind: "clip-l",
    label: "FLUX.2 klein CLIP-L GGUF",
    repo: "leejet/FLUX.2-klein-4B-GGUF",
    file: null,
    approxSizeBytes: null,
    installed: false,
    path: null,
    source: "registry",
  },
  {
    id: "flux-2-klein-t5xxl-gguf",
    kind: "t5xxl",
    label: "FLUX.2 klein T5 XXL GGUF",
    repo: "leejet/FLUX.2-klein-4B-GGUF",
    file: null,
    approxSizeBytes: null,
    installed: false,
    path: null,
    source: "registry",
  },
  {
    id: "flux-2-klein-vae-gguf",
    kind: "vae",
    label: "FLUX.2 klein VAE GGUF",
    repo: "leejet/FLUX.2-klein-4B-GGUF",
    file: null,
    approxSizeBytes: null,
    installed: false,
    path: null,
    source: "registry",
  },
  {
    id: "qwen-image-text-encoder-gguf",
    kind: "text-encoder",
    label: "Qwen Image text encoder GGUF",
    repo: "QuantStack/Qwen-Image-GGUF",
    file: null,
    approxSizeBytes: null,
    installed: false,
    path: null,
    source: "registry",
  },
  {
    id: "qwen-image-vae-gguf",
    kind: "vae",
    label: "Qwen Image VAE GGUF",
    repo: "QuantStack/Qwen-Image-GGUF",
    file: null,
    approxSizeBytes: null,
    installed: false,
    path: null,
    source: "registry",
  },
  {
    id: "qwen-image-encoder-gguf",
    kind: "image-encoder",
    label: "Qwen Image encoder / CLIP vision GGUF",
    repo: "QuantStack/Qwen-Image-GGUF",
    file: null,
    approxSizeBytes: null,
    installed: false,
    path: null,
    source: "registry",
  },
];

export type LocalImageModelsInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

export async function listLocalImageModels(invoke: LocalImageModelsInvoke = tauriInvoke): Promise<LocalImageModelInfo[]> {
  const models = await invoke("local_image_models_list") as Array<LocalImageModelInfo | RustLocalImageModelInfo>;
  return models.map(normalizeLocalImageModelInfo);
}

export async function downloadLocalImageModel(
  request: LocalImageModelDownloadRequest,
  invoke: LocalImageModelsInvoke = tauriInvoke,
): Promise<void> {
  await invoke("local_image_models_download", {
    id: request.id,
    repo: request.repo ?? null,
    file: request.file ?? null,
    kind: request.kind ?? null,
  });
}

export async function cancelLocalImageModelDownload(id: string, invoke: LocalImageModelsInvoke = tauriInvoke): Promise<void> {
  await invoke("local_image_models_cancel_download", { id });
}

interface RustLocalImageModelInfo {
  id: string;
  kind: LocalImageModelKind;
  label: string;
  repo: string | null;
  file: string | null;
  approx_size_bytes: number | null;
  installed: boolean;
  path: string | null;
  source: string;
}

function normalizeLocalImageModelInfo(model: LocalImageModelInfo | RustLocalImageModelInfo): LocalImageModelInfo {
  if ("approxSizeBytes" in model) {
    return model;
  }
  return {
    id: model.id,
    kind: model.kind,
    label: model.label,
    repo: model.repo,
    file: model.file,
    approxSizeBytes: model.approx_size_bytes,
    installed: model.installed,
    path: model.path,
    source: model.source,
  };
}
