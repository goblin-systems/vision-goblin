use base64::Engine;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::package_install::{download_verified_archive, extract_zip_archive};

const KIND_DIFFUSION_MODEL: &str = "diffusion-model";
const KIND_VAE: &str = "vae";
const KIND_TEXT_ENCODER: &str = "text-encoder";
const KIND_CLIP_L: &str = "clip-l";
const KIND_T5XXL: &str = "t5xxl";
const KIND_IMAGE_ENCODER: &str = "image-encoder";
const KIND_IMAGE_ADAPTER: &str = "image-adapter";
const PROGRESS_EVENT: &str = "local-image-model-download-progress";
const RUNNER_VERSION: &str = "master-782-b290693";
const QUICKSR_PACK_ID: &str = "quicksr-onnx";
const QUICKSR_PACK_VERSION: &str = "1";
static JOB_SEQUENCE: AtomicU64 = AtomicU64::new(0);

struct RunnerPackage {
    backend: &'static str,
    url: &'static str,
    sha256: &'static str,
    size: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImageRuntimeStatus {
    installed: bool,
    backend: String,
    version: String,
    download_size_bytes: u64,
    runner_path: Option<String>,
}

struct RegistryEntry {
    id: &'static str,
    kind: &'static str,
    label: &'static str,
    repo: &'static str,
    file: Option<&'static str>,
    approx_size_bytes: Option<u64>,
}

const REGISTRY: &[RegistryEntry] = &[
    RegistryEntry {
        id: "z-image-turbo-gguf",
        kind: KIND_DIFFUSION_MODEL,
        label: "Z-Image Turbo GGUF",
        repo: "leejet/Z-Image-Turbo-GGUF",
        file: None,
        approx_size_bytes: None,
    },
    RegistryEntry {
        id: "flux-2-klein-4b-gguf",
        kind: KIND_DIFFUSION_MODEL,
        label: "FLUX.2 klein 4B GGUF",
        repo: "leejet/FLUX.2-klein-4B-GGUF",
        file: None,
        approx_size_bytes: None,
    },
    RegistryEntry {
        id: "qwen-image-gguf",
        kind: KIND_DIFFUSION_MODEL,
        label: "Qwen Image GGUF",
        repo: "QuantStack/Qwen-Image-GGUF",
        file: None,
        approx_size_bytes: None,
    },
    RegistryEntry {
        id: "z-image-turbo-vae-gguf",
        kind: KIND_VAE,
        label: "Z-Image Turbo VAE GGUF",
        repo: "leejet/Z-Image-Turbo-GGUF",
        file: None,
        approx_size_bytes: None,
    },
    RegistryEntry {
        id: "flux-2-klein-clip-l-gguf",
        kind: KIND_CLIP_L,
        label: "FLUX.2 klein CLIP-L GGUF",
        repo: "leejet/FLUX.2-klein-4B-GGUF",
        file: None,
        approx_size_bytes: None,
    },
    RegistryEntry {
        id: "flux-2-klein-t5xxl-gguf",
        kind: KIND_T5XXL,
        label: "FLUX.2 klein T5 XXL GGUF",
        repo: "leejet/FLUX.2-klein-4B-GGUF",
        file: None,
        approx_size_bytes: None,
    },
    RegistryEntry {
        id: "flux-2-klein-vae-gguf",
        kind: KIND_VAE,
        label: "FLUX.2 klein VAE GGUF",
        repo: "leejet/FLUX.2-klein-4B-GGUF",
        file: None,
        approx_size_bytes: None,
    },
    RegistryEntry {
        id: "qwen-image-text-encoder-gguf",
        kind: KIND_TEXT_ENCODER,
        label: "Qwen Image text encoder GGUF",
        repo: "QuantStack/Qwen-Image-GGUF",
        file: None,
        approx_size_bytes: None,
    },
    RegistryEntry {
        id: "qwen-image-vae-gguf",
        kind: KIND_VAE,
        label: "Qwen Image VAE GGUF",
        repo: "QuantStack/Qwen-Image-GGUF",
        file: None,
        approx_size_bytes: None,
    },
    RegistryEntry {
        id: "qwen-image-encoder-gguf",
        kind: KIND_IMAGE_ENCODER,
        label: "Qwen Image encoder / CLIP vision GGUF",
        repo: "QuantStack/Qwen-Image-GGUF",
        file: None,
        approx_size_bytes: None,
    },
];

pub struct LocalImageModelsState {
    models_dir: PathBuf,
    cancel_flags: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl LocalImageModelsState {
    pub fn new(models_dir: PathBuf) -> Self {
        Self {
            models_dir,
            cancel_flags: Mutex::new(HashMap::new()),
        }
    }

    fn model_dir(&self, id: &str) -> PathBuf {
        self.models_dir.join(sanitize_id(id))
    }

    fn download_dest(&self, id: &str, file: &str) -> PathBuf {
        self.model_dir(id).join(local_relpath(file))
    }
}

#[derive(Serialize, Clone)]
pub struct LocalImageModelInfo {
    id: String,
    kind: String,
    label: String,
    repo: Option<String>,
    file: Option<String>,
    approx_size_bytes: Option<u64>,
    installed: bool,
    path: Option<String>,
    source: String,
}

#[derive(Serialize, Clone)]
pub struct DownloadProgress {
    id: String,
    downloaded: u64,
    total: Option<u64>,
    status: String,
    error: Option<String>,
    path: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImageStatus {
    ok: bool,
    message: String,
    model_count: Option<u32>,
    backend: String,
    runner_path: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImageInferRequest {
    task_id: String,
    family: String,
    prompt: String,
    executable_path: Option<String>,
    backend: Option<String>,
    model_path: Option<String>,
    vae_path: Option<String>,
    text_encoder_path: Option<String>,
    clip_l_path: Option<String>,
    t5xxl_path: Option<String>,
    image_encoder_path: Option<String>,
    image_adapter_path: Option<String>,
    extra_args: Option<String>,
    input_image: Option<String>,
    input_mask: Option<String>,
    #[serde(default)]
    reference_images: Vec<String>,
    operation: Option<String>,
    intensity: Option<f32>,
    scale_factor: Option<f32>,
    guide_mode: Option<String>,
    structured_context: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalImageInferResponse {
    model: String,
    image: String,
    mime_type: String,
    width: Option<u32>,
    height: Option<u32>,
    warnings: Vec<String>,
}

#[tauri::command]
pub fn local_image_models_list(
    state: State<'_, LocalImageModelsState>,
) -> Result<Vec<LocalImageModelInfo>, String> {
    let mut result: Vec<LocalImageModelInfo> = REGISTRY
        .iter()
        .map(|entry| registry_info(entry, &state.models_dir))
        .collect();
    result.extend(scan_custom_models(&state.models_dir, &result));
    result.extend(scan_hf_cache());
    Ok(result)
}

#[tauri::command]
pub async fn local_image_models_download(
    id: String,
    repo: Option<String>,
    file: Option<String>,
    kind: Option<String>,
    app: AppHandle,
    state: State<'_, LocalImageModelsState>,
) -> Result<(), String> {
    let registry_entry = REGISTRY.iter().find(|entry| entry.id == id);
    let repo = repo
        .filter(|value| !value.trim().is_empty())
        .or_else(|| registry_entry.map(|entry| entry.repo.to_string()))
        .ok_or_else(|| format!("No Hugging Face repo known for model '{id}'"))?;
    let kind = kind
        .filter(|value| !value.trim().is_empty())
        .or_else(|| registry_entry.map(|entry| entry.kind.to_string()))
        .unwrap_or_else(|| KIND_DIFFUSION_MODEL.to_string());
    validate_repo(&repo)?;

    let file = match file.filter(|value| !value.trim().is_empty()) {
        Some(file) => file,
        None => registry_entry
            .and_then(|entry| entry.file.map(str::to_string))
            .map(Ok)
            .unwrap_or_else(|| resolve_default_gguf_file(&repo, &kind))?,
    };
    validate_file(&file)?;

    let dest = state.download_dest(&id, &file);
    if dest.exists() {
        return Err(format!("Model already downloaded at {}", dest.display()));
    }

    let cancel = Arc::new(AtomicBool::new(false));
    {
        let mut flags = state
            .cancel_flags
            .lock()
            .map_err(|error| error.to_string())?;
        if flags.contains_key(&id) {
            return Err(format!("Download for '{id}' is already in progress"));
        }
        flags.insert(id.clone(), cancel.clone());
    }

    let url = format!("https://huggingface.co/{repo}/resolve/main/{file}");
    let task_id = id.clone();
    let task_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        download_file(&task_app, &task_id, &url, &dest, &cancel)
    })
    .await
    .map_err(|error| format!("Download task panicked: {error}"))?;

    if let Ok(mut flags) = state.cancel_flags.lock() {
        flags.remove(&id);
    }

    match result {
        Ok(path) => {
            let _ = app.emit(
                PROGRESS_EVENT,
                DownloadProgress {
                    id,
                    downloaded: 0,
                    total: None,
                    status: "done".to_string(),
                    error: None,
                    path: Some(path.to_string_lossy().to_string()),
                },
            );
            let _ = kind;
            Ok(())
        }
        Err(error) => {
            let status = if error == "cancelled" {
                "cancelled"
            } else {
                "error"
            };
            let _ = app.emit(
                PROGRESS_EVENT,
                DownloadProgress {
                    id,
                    downloaded: 0,
                    total: None,
                    status: status.to_string(),
                    error: Some(error.clone()),
                    path: None,
                },
            );
            Err(error)
        }
    }
}

#[tauri::command]
pub fn local_image_models_cancel_download(
    id: String,
    state: State<'_, LocalImageModelsState>,
) -> Result<(), String> {
    let flags = state
        .cancel_flags
        .lock()
        .map_err(|error| error.to_string())?;
    match flags.get(&id) {
        Some(flag) => {
            flag.store(true, Ordering::Relaxed);
            Ok(())
        }
        None => Err(format!("No active download for '{id}'")),
    }
}

#[tauri::command]
pub fn local_image_runtime_status(
    app: AppHandle,
    backend: Option<String>,
) -> Result<LocalImageRuntimeStatus, String> {
    runtime_status(&app, backend.as_deref())
}

#[tauri::command]
pub async fn local_image_runtime_install(
    app: AppHandle,
    backend: Option<String>,
) -> Result<LocalImageRuntimeStatus, String> {
    let requested = normalize_backend(backend.as_deref())?;
    let package = runner_package(&requested)?;
    let install_backend = package.backend.to_string();
    let task_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || install_runner_package(&task_app, package))
        .await
        .map_err(|error| format!("Local runtime install task panicked: {error}"))??;
    runtime_status(&app, Some(&install_backend))
}

#[tauri::command]
pub fn local_image_status(
    app: AppHandle,
    executable_path: Option<String>,
    backend: Option<String>,
    model_path: String,
    vae_path: Option<String>,
    text_encoder_path: Option<String>,
    clip_l_path: Option<String>,
    t5xxl_path: Option<String>,
    image_encoder_path: Option<String>,
    image_adapter_path: Option<String>,
    extra_args: Option<String>,
) -> Result<LocalImageStatus, String> {
    let _ = extra_args;
    let runner = resolve_runner(&app, executable_path.as_deref(), backend.as_deref())?;
    validate_existing_file("main image model", &model_path)?;
    for (label, path) in [
        ("VAE", vae_path),
        ("text encoder", text_encoder_path),
        ("CLIP-L", clip_l_path),
        ("T5 XXL", t5xxl_path),
        ("image encoder", image_encoder_path),
        ("image adapter", image_adapter_path),
    ] {
        if let Some(path) = path.filter(|value| !value.trim().is_empty()) {
            validate_existing_file(label, &path)?;
        }
    }
    Ok(LocalImageStatus {
        ok: true,
        message: format!(
            "Local stable-diffusion.cpp is ready with the {} backend. Runner: {}",
            runner.backend,
            runner.path.display()
        ),
        model_count: Some(1),
        backend: runner.backend,
        runner_path: runner.path.to_string_lossy().to_string(),
    })
}

#[tauri::command]
pub async fn local_image_infer(
    app: AppHandle,
    request: LocalImageInferRequest,
) -> Result<LocalImageInferResponse, String> {
    tauri::async_runtime::spawn_blocking(move || run_local_image_infer(app, request))
        .await
        .map_err(|error| format!("Local image task panicked: {error}"))?
}

fn run_local_image_infer(
    app: AppHandle,
    request: LocalImageInferRequest,
) -> Result<LocalImageInferResponse, String> {
    let work_dir = std::env::temp_dir().join(format!(
        "vision-goblin-local-image-{}-{}-{}",
        sanitize_id(&request.task_id),
        std::process::id(),
        JOB_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    ));
    let work_dir_guard = TempDirGuard::create(work_dir)?;
    let work_dir = work_dir_guard.path();
    let output = work_dir.join("output.png");

    if request.operation.as_deref() == Some("upscale") {
        let input = request
            .input_image
            .as_deref()
            .ok_or("Local upscale requires an input image.")?;
        resize_data_url_to_png(input, request.scale_factor.unwrap_or(2.0), &output)?;
        return png_response(
            format!("{QUICKSR_PACK_ID}-fallback-v{QUICKSR_PACK_VERSION}"),
            &output,
            vec![format!(
                "QuickSR ONNX pack {QUICKSR_PACK_VERSION} is not enabled; used deterministic high-quality Lanczos3 resize."
            )],
        );
    }

    let runner = resolve_runner(
        &app,
        request.executable_path.as_deref(),
        request.backend.as_deref(),
    )?;
    let model = required_path("main image model", request.model_path.as_deref())?;
    let args = build_sd_args(&request, &model, &output, work_dir)?;
    let image_adapter_ignored = request
        .image_adapter_path
        .as_deref()
        .is_some_and(|value| !value.trim().is_empty());

    let mut command = Command::new(&runner.path);
    command.args(&args);
    if runner.backend == "vulkan" && cfg!(target_os = "windows") {
        command.env("GGML_VK_FORCE_MAX_ALLOCATION_SIZE", "4294967295");
    }
    let output_result = command
        .output()
        .map_err(|error| format!("Failed to start stable-diffusion.cpp: {error}"))?;
    if !output_result.status.success() {
        let context = request.structured_context.as_deref().unwrap_or_default();
        let guide_mode = request.guide_mode.as_deref().unwrap_or_default();
        let diagnostic = redact_sensitive_text(
            &command_error_output(&output_result),
            &[context, guide_mode],
        );
        return Err(format!(
            "stable-diffusion.cpp failed with status {}: {}",
            output_result.status, diagnostic
        ));
    }
    png_response(
        model.to_string_lossy().to_string(),
        &output,
        if image_adapter_ignored {
            vec!["The selected image adapter was ignored because the current stable-diffusion.cpp CLI does not expose IP-Adapter weights.".to_string()]
        } else {
            Vec::new()
        },
    )
}

fn build_sd_args(
    request: &LocalImageInferRequest,
    model: &Path,
    output: &Path,
    work_dir: &Path,
) -> Result<Vec<String>, String> {
    let mut args = vec![
        main_model_flag(model).to_string(),
        model.to_string_lossy().to_string(),
        "-p".to_string(),
        effective_prompt(
            &request.prompt,
            request.guide_mode.as_deref(),
            request.structured_context.as_deref(),
        ),
        "-o".to_string(),
        output.to_string_lossy().to_string(),
    ];
    if let Some(width) = request.width {
        args.extend(["-W".to_string(), width.to_string()]);
    }
    if let Some(height) = request.height {
        args.extend(["-H".to_string(), height.to_string()]);
    }
    add_optional_arg(&mut args, "--vae", request.vae_path.as_deref());
    add_optional_arg(&mut args, "--llm", request.text_encoder_path.as_deref());
    add_optional_arg(&mut args, "--clip_l", request.clip_l_path.as_deref());
    add_optional_arg(&mut args, "--t5xxl", request.t5xxl_path.as_deref());
    add_optional_arg(
        &mut args,
        "--clip_vision",
        request.image_encoder_path.as_deref(),
    );
    if let Some(extra_args) = request
        .extra_args
        .as_deref()
        .filter(|value| !value.trim().is_empty())
    {
        args.extend(split_extra_args(extra_args));
    }

    if request.family == "inpainting" || request.family == "enhancement" {
        let image_path = write_data_url(
            &work_dir.join("input.png"),
            request
                .input_image
                .as_deref()
                .ok_or("Local image task requires an input image.")?,
        )?;
        args.extend([
            "--init-img".to_string(),
            image_path.to_string_lossy().to_string(),
        ]);
        if let Some(strength) = bounded_strength(request.intensity) {
            args.extend(["--strength".to_string(), format_float(strength)]);
        }
    }
    if request.family == "inpainting" {
        let mask_path = write_data_url(
            &work_dir.join("mask.png"),
            request
                .input_mask
                .as_deref()
                .ok_or("Local inpainting requires a mask image.")?,
        )?;
        args.extend([
            "--mask".to_string(),
            mask_path.to_string_lossy().to_string(),
        ]);
    }
    for (index, reference) in request.reference_images.iter().enumerate() {
        let reference_path =
            write_data_url(&work_dir.join(format!("reference-{index}.png")), reference)?;
        args.extend([
            "-r".to_string(),
            reference_path.to_string_lossy().to_string(),
        ]);
    }
    Ok(args)
}

fn registry_info(entry: &RegistryEntry, models_dir: &Path) -> LocalImageModelInfo {
    let path = first_gguf_in(&models_dir.join(sanitize_id(entry.id)));
    LocalImageModelInfo {
        id: entry.id.to_string(),
        kind: entry.kind.to_string(),
        label: entry.label.to_string(),
        repo: Some(entry.repo.to_string()),
        file: entry.file.map(str::to_string),
        approx_size_bytes: path
            .as_ref()
            .and_then(|path| path.metadata().ok().map(|meta| meta.len()))
            .or(entry.approx_size_bytes),
        installed: path.is_some(),
        path: path.map(|path| path.to_string_lossy().to_string()),
        source: if first_gguf_in(&models_dir.join(sanitize_id(entry.id))).is_some() {
            "downloaded"
        } else {
            "registry"
        }
        .to_string(),
    }
}

fn scan_custom_models(
    models_dir: &Path,
    known: &[LocalImageModelInfo],
) -> Vec<LocalImageModelInfo> {
    let mut found = Vec::new();
    let Ok(entries) = std::fs::read_dir(models_dir) else {
        return found;
    };
    for entry in entries.flatten() {
        let dir = entry.path();
        if !dir.is_dir() {
            continue;
        }
        let id = entry.file_name().to_string_lossy().to_string();
        if known.iter().any(|model| sanitize_id(&model.id) == id) {
            continue;
        }
        collect_local_gguf_files(&dir, &id, "custom", &mut found);
    }
    found
}

fn scan_hf_cache() -> Vec<LocalImageModelInfo> {
    let mut found = Vec::new();
    let Some(hub) = hf_cache_dir().map(|dir| dir.join("hub")) else {
        return found;
    };
    let Ok(repos) = std::fs::read_dir(&hub) else {
        return found;
    };
    for repo in repos.flatten() {
        let repo_dir_name = repo.file_name().to_string_lossy().to_string();
        if !repo_dir_name.starts_with("models--") {
            continue;
        }
        let repo_name = repo_dir_name
            .trim_start_matches("models--")
            .replace("--", "/");
        let snapshots = repo.path().join("snapshots");
        let Ok(revisions) = std::fs::read_dir(&snapshots) else {
            continue;
        };
        for revision in revisions.flatten() {
            collect_hf_gguf_files(&revision.path(), &repo_name, 0, &mut found);
        }
    }
    found
}

fn collect_local_gguf_files(
    dir: &Path,
    id: &str,
    source: &str,
    out: &mut Vec<LocalImageModelInfo>,
) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_local_gguf_files(&path, id, source, out);
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".gguf") {
            continue;
        }
        out.push(model_info_from_path(
            id.to_string(),
            classify_kind(id, &name),
            format!("{name} ({source})"),
            path,
            source,
            None,
        ));
    }
}

fn collect_hf_gguf_files(dir: &Path, repo: &str, depth: usize, out: &mut Vec<LocalImageModelInfo>) {
    if depth > 2 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_hf_gguf_files(&path, repo, depth + 1, out);
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.ends_with(".gguf") {
            continue;
        }
        out.push(model_info_from_path(
            format!("hf-cache:{}", path.to_string_lossy()),
            classify_kind(repo, &name),
            format!("{repo} / {name} (HF cache)"),
            path,
            "hf-cache",
            Some(repo.to_string()),
        ));
    }
}

fn model_info_from_path(
    id: String,
    kind: String,
    label: String,
    path: PathBuf,
    source: &str,
    repo: Option<String>,
) -> LocalImageModelInfo {
    let file = path
        .file_name()
        .map(|name| name.to_string_lossy().to_string());
    LocalImageModelInfo {
        id,
        kind,
        label,
        repo,
        file,
        approx_size_bytes: path.metadata().ok().map(|meta| meta.len()),
        installed: true,
        path: Some(path.to_string_lossy().to_string()),
        source: source.to_string(),
    }
}

fn classify_kind(id_or_repo: &str, file: &str) -> String {
    let haystack = format!("{} {}", id_or_repo, file).to_lowercase();
    if haystack.contains("ip-adapter") || haystack.contains("ip_adapter") {
        return KIND_IMAGE_ADAPTER.to_string();
    }
    if haystack.contains("clip-vision")
        || haystack.contains("clip_vision")
        || haystack.contains("image-encoder")
    {
        return KIND_IMAGE_ENCODER.to_string();
    }
    if haystack.contains("t5") {
        return KIND_T5XXL.to_string();
    }
    if haystack.contains("clip_l") || haystack.contains("clip-l") {
        return KIND_CLIP_L.to_string();
    }
    if haystack.contains("text_encoder") || haystack.contains("text-encoder") {
        return KIND_TEXT_ENCODER.to_string();
    }
    if haystack.contains("vae") {
        return KIND_VAE.to_string();
    }
    KIND_DIFFUSION_MODEL.to_string()
}

fn resolve_default_gguf_file(repo: &str, kind: &str) -> Result<String, String> {
    let url = format!("https://huggingface.co/api/models/{repo}");
    let mut response = ureq::get(&url)
        .call()
        .map_err(|error| format!("Failed to query Hugging Face repo files: {error}"))?;
    if response.status().as_u16() != 200 {
        return Err(format!(
            "Hugging Face repo query failed with HTTP {}",
            response.status()
        ));
    }
    let mut body = String::new();
    response
        .body_mut()
        .as_reader()
        .read_to_string(&mut body)
        .map_err(|error| error.to_string())?;
    let payload: serde_json::Value = serde_json::from_str(&body)
        .map_err(|error| format!("Failed to parse Hugging Face repo response: {error}"))?;
    let siblings = payload
        .get("siblings")
        .and_then(|value| value.as_array())
        .ok_or("Hugging Face repo response did not include file siblings.")?;
    let mut files: Vec<String> = siblings
        .iter()
        .filter_map(|item| item.get("rfilename").and_then(|value| value.as_str()))
        .filter(|name| name.ends_with(".gguf"))
        .filter(|name| file_matches_kind(name, kind))
        .map(str::to_string)
        .collect();
    files.sort_by_key(|name| (!name.to_lowercase().contains("q4_k_m"), name.clone()));
    files
        .into_iter()
        .next()
        .ok_or_else(|| format!("No {kind} .gguf file found in {repo}. Enter a specific file name."))
}

fn file_matches_kind(file: &str, kind: &str) -> bool {
    if kind == KIND_DIFFUSION_MODEL {
        return classify_kind("", file) == KIND_DIFFUSION_MODEL;
    }
    classify_kind("", file) == kind
}

fn download_file(
    app: &AppHandle,
    id: &str,
    url: &str,
    dest: &Path,
    cancel: &AtomicBool,
) -> Result<PathBuf, String> {
    let mut response = ureq::get(url)
        .call()
        .map_err(|error| format!("Download request failed: {error}"))?;
    if response.status().as_u16() != 200 {
        return Err(format!(
            "Download failed: HTTP {} for {url}",
            response.status()
        ));
    }
    let total = response
        .headers()
        .get("content-length")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse().ok());
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("Failed to create model directory: {error}"))?;
    }
    let part_path = dest.with_extension("part");
    let mut out = std::fs::File::create(&part_path)
        .map_err(|error| format!("Failed to create {}: {error}", part_path.display()))?;
    let mut reader = response.body_mut().as_reader();
    let mut buf = [0u8; 64 * 1024];
    let mut downloaded = 0u64;
    let mut last_emit = Instant::now();
    loop {
        if cancel.load(Ordering::Relaxed) {
            drop(out);
            let _ = std::fs::remove_file(&part_path);
            return Err("cancelled".to_string());
        }
        let read = reader
            .read(&mut buf)
            .map_err(|error| format!("Download stream error: {error}"))?;
        if read == 0 {
            break;
        }
        out.write_all(&buf[..read])
            .map_err(|error| format!("Failed writing model file: {error}"))?;
        downloaded += read as u64;
        if last_emit.elapsed() >= Duration::from_millis(250) {
            last_emit = Instant::now();
            let _ = app.emit(
                PROGRESS_EVENT,
                DownloadProgress {
                    id: id.to_string(),
                    downloaded,
                    total,
                    status: "downloading".to_string(),
                    error: None,
                    path: None,
                },
            );
        }
    }
    out.flush().map_err(|error| error.to_string())?;
    drop(out);
    std::fs::rename(&part_path, dest)
        .map_err(|error| format!("Failed to move downloaded file into place: {error}"))?;
    Ok(dest.to_path_buf())
}

fn write_data_url(path: &Path, data_url: &str) -> Result<PathBuf, String> {
    let bytes = decode_data_url(data_url)?;
    std::fs::write(path, bytes)
        .map_err(|error| format!("Failed to write {}: {error}", path.display()))?;
    Ok(path.to_path_buf())
}

fn decode_data_url(data_url: &str) -> Result<Vec<u8>, String> {
    let encoded = data_url
        .split_once(',')
        .map(|(_, data)| data)
        .unwrap_or(data_url);
    base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|error| format!("Failed to decode image data: {error}"))
}

fn bounded_strength(intensity: Option<f32>) -> Option<f32> {
    intensity
        .filter(|value| value.is_finite())
        .map(|value| value.clamp(0.0, 1.0))
}

fn format_float(value: f32) -> String {
    value.to_string()
}

fn effective_prompt(
    prompt: &str,
    guide_mode: Option<&str>,
    structured_context: Option<&str>,
) -> String {
    let mut result = prompt.to_string();
    if let Some(guide_mode) = guide_mode.filter(|value| !value.trim().is_empty()) {
        if !result.to_lowercase().contains(&guide_mode.to_lowercase()) {
            result.push_str("\nGuide mode: ");
            result.push_str(guide_mode);
        }
    }
    if let Some(context) = structured_context.filter(|value| !value.trim().is_empty()) {
        if !result.to_lowercase().contains(&context.to_lowercase()) {
            result.push_str("\nStructured context: ");
            result.push_str(context);
        }
    }
    result
}

fn redact_sensitive_text(value: &str, sensitive_values: &[&str]) -> String {
    if sensitive_values
        .iter()
        .any(|sensitive| !sensitive.trim().is_empty())
    {
        "Diagnostic output omitted because the request contained private edit context.".to_string()
    } else {
        value.to_string()
    }
}

fn resize_data_url_to_png(
    data_url: &str,
    scale_factor: f32,
    output: &Path,
) -> Result<(u32, u32), String> {
    if !scale_factor.is_finite() || scale_factor <= 0.0 {
        return Err("Local upscale requires a positive finite scale factor.".to_string());
    }
    let bytes = decode_data_url(data_url)?;
    let source = image::load_from_memory(&bytes)
        .map_err(|error| format!("Failed to decode upscale input image: {error}"))?;
    let width = scaled_dimension(source.width(), scale_factor)?;
    let height = scaled_dimension(source.height(), scale_factor)?;
    let resized = source.resize_exact(width, height, image::imageops::FilterType::Lanczos3);
    resized
        .save_with_format(output, image::ImageFormat::Png)
        .map_err(|error| format!("Failed to write local upscale output: {error}"))?;
    Ok((width, height))
}

fn scaled_dimension(value: u32, scale_factor: f32) -> Result<u32, String> {
    let scaled = (value as f64 * scale_factor as f64).round();
    if !scaled.is_finite() || scaled < 1.0 || scaled > u32::MAX as f64 {
        return Err("Requested upscale dimensions are out of range.".to_string());
    }
    Ok(scaled as u32)
}

fn png_response(
    model: String,
    output: &Path,
    warnings: Vec<String>,
) -> Result<LocalImageInferResponse, String> {
    let bytes = std::fs::read(output)
        .map_err(|error| format!("Failed to read local inference output: {error}"))?;
    let format = image::guess_format(&bytes)
        .map_err(|error| format!("Failed to identify local inference output: {error}"))?;
    if format != image::ImageFormat::Png {
        return Err("Local inference output was not a PNG image.".to_string());
    }
    let dimensions = image::image_dimensions(output)
        .map_err(|error| format!("Failed to read local inference output dimensions: {error}"))?;
    let data = base64::engine::general_purpose::STANDARD.encode(bytes);
    Ok(LocalImageInferResponse {
        model,
        image: format!("data:image/png;base64,{data}"),
        mime_type: "image/png".to_string(),
        width: Some(dimensions.0),
        height: Some(dimensions.1),
        warnings,
    })
}

struct TempDirGuard {
    path: PathBuf,
}

impl TempDirGuard {
    fn create(path: PathBuf) -> Result<Self, String> {
        std::fs::create_dir(&path)
            .map_err(|error| format!("Failed to create temp directory: {error}"))?;
        Ok(Self { path })
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

fn add_optional_arg(args: &mut Vec<String>, flag: &str, path: Option<&str>) {
    if let Some(path) = path.filter(|value| !value.trim().is_empty()) {
        args.extend([flag.to_string(), path.to_string()]);
    }
}

fn main_model_flag(path: &Path) -> &'static str {
    if path
        .extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("gguf"))
    {
        "--diffusion-model"
    } else {
        "-m"
    }
}

fn command_error_output(output: &std::process::Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    match (stderr.is_empty(), stdout.is_empty()) {
        (false, false) => format!("{stderr}\n{stdout}"),
        (false, true) => stderr,
        (true, false) => stdout,
        (true, true) => "No diagnostic output was produced.".to_string(),
    }
}

fn split_extra_args(value: &str) -> Vec<String> {
    value.split_whitespace().map(str::to_string).collect()
}

fn required_path(label: &str, value: Option<&str>) -> Result<PathBuf, String> {
    let value = value
        .filter(|path| !path.trim().is_empty())
        .ok_or_else(|| format!("Missing {label}."))?;
    validate_existing_file(label, value)?;
    Ok(PathBuf::from(value))
}

struct ResolvedRunner {
    path: PathBuf,
    backend: String,
}

fn resolve_runner(
    app: &AppHandle,
    override_path: Option<&str>,
    requested_backend: Option<&str>,
) -> Result<ResolvedRunner, String> {
    let backend = normalize_backend(requested_backend)?;
    resolve_runner_with_roots(override_path, &backend, runner_roots(app))
}

fn resolve_runner_with_roots(
    override_path: Option<&str>,
    requested_backend: &str,
    roots: Vec<PathBuf>,
) -> Result<ResolvedRunner, String> {
    if let Some(path) = override_path.filter(|value| !value.trim().is_empty()) {
        let path = PathBuf::from(path);
        validate_existing_file("stable-diffusion.cpp executable", &path.to_string_lossy())?;
        return Ok(ResolvedRunner {
            path,
            backend: if requested_backend == "auto" {
                "custom".to_string()
            } else {
                requested_backend.to_string()
            },
        });
    }

    let backends = backend_priority(requested_backend);
    for backend in &backends {
        for root in &roots {
            for candidate in backend_runner_candidates(root, backend) {
                if candidate.is_file() {
                    return Ok(ResolvedRunner {
                        path: candidate,
                        backend: (*backend).to_string(),
                    });
                }
            }
        }
    }

    Err(format!(
        "No stable-diffusion.cpp runner was found for backend '{}'. Use Install runtime in AI settings, install a {} runner in resources/bin, or set Custom runner path.",
        requested_backend,
        backends.join(", ")
    ))
}

fn runner_roots(app: &AppHandle) -> Vec<PathBuf> {
    let mut roots = vec![PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("resources")
        .join("bin")];
    if let Ok(app_data_dir) = app.path().app_data_dir() {
        roots.push(app_data_dir.join("local-image-runners"));
    }
    if let Ok(resource_dir) = app.path().resource_dir() {
        roots.push(resource_dir.join("bin"));
        roots.push(resource_dir);
    }
    if let Ok(current_exe) = std::env::current_exe() {
        if let Some(parent) = current_exe.parent() {
            roots.push(parent.join("bin"));
            roots.push(parent.to_path_buf());
        }
    }
    roots
}

fn runtime_status(
    app: &AppHandle,
    requested_backend: Option<&str>,
) -> Result<LocalImageRuntimeStatus, String> {
    let requested = normalize_backend(requested_backend)?;
    let package = runner_package(&requested)?;
    let resolved = resolve_runner(app, None, Some(package.backend)).ok();
    Ok(LocalImageRuntimeStatus {
        installed: resolved.is_some(),
        backend: package.backend.to_string(),
        version: RUNNER_VERSION.to_string(),
        download_size_bytes: package.size,
        runner_path: resolved.map(|runner| runner.path.to_string_lossy().to_string()),
    })
}

fn runner_package(requested_backend: &str) -> Result<RunnerPackage, String> {
    let backend = if requested_backend == "auto" {
        if cfg!(target_os = "macos") {
            "metal"
        } else {
            "vulkan"
        }
    } else {
        requested_backend
    };

    package_for_platform(backend).ok_or_else(|| {
        format!(
            "Automatic runtime download is not available for the {backend} backend on this platform. Choose Auto or provide a custom runner."
        )
    })
}

fn package_for_platform(backend: &str) -> Option<RunnerPackage> {
    #[cfg(target_os = "windows")]
    let package = match backend {
        "vulkan" => Some(RunnerPackage {
            backend: "vulkan",
            url: "https://github.com/leejet/stable-diffusion.cpp/releases/download/master-782-b290693/sd-master-b290693-bin-win-vulkan-x64.zip",
            sha256: "431dd14e12cc5fb1abdc20ab213bbfdf390f18766ed7f54ecfd61d6b467a7915",
            size: 37_747_777,
        }),
        "cuda" => Some(RunnerPackage {
            backend: "cuda",
            url: "https://github.com/leejet/stable-diffusion.cpp/releases/download/master-782-b290693/sd-master-b290693-bin-win-cuda12-x64.zip",
            sha256: "bc7aa2f6d471b324bfbc76f108a5cb3b76de29cb892d12609647e11b041f8a02",
            size: 361_929_826,
        }),
        "rocm" => Some(RunnerPackage {
            backend: "rocm",
            url: "https://github.com/leejet/stable-diffusion.cpp/releases/download/master-782-b290693/sd-master-b290693-bin-win-rocm-7.13.0-x64.zip",
            sha256: "58d1428f913505f99ad11f268d98bb2ae0c11594892db40f2113d9df4404c21a",
            size: 256_533_054,
        }),
        "cpu" => Some(RunnerPackage {
            backend: "cpu",
            url: "https://github.com/leejet/stable-diffusion.cpp/releases/download/master-782-b290693/sd-master-b290693-bin-win-cpu-x64.zip",
            sha256: "38da3539d3af6918f4c218fd198ac6e26cd71249e54feb3a491d184d3ca94ea0",
            size: 23_752_890,
        }),
        _ => None,
    };

    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    let package = match backend {
        "metal" => Some(RunnerPackage {
            backend: "metal",
            url: "https://github.com/leejet/stable-diffusion.cpp/releases/download/master-782-b290693/sd-master-b290693-bin-Darwin-macOS-26.4-arm64.zip",
            sha256: "61620d31fa787d318ca1ec67ba73ef77b3236bc3a2dc891d66c161c7b075e45c",
            size: 49_381_624,
        }),
        _ => None,
    };

    #[cfg(all(target_os = "macos", not(target_arch = "aarch64")))]
    let package: Option<RunnerPackage> = None;

    #[cfg(target_os = "linux")]
    let package = match backend {
        "vulkan" => Some(RunnerPackage {
            backend: "vulkan",
            url: "https://github.com/leejet/stable-diffusion.cpp/releases/download/master-782-b290693/sd-master-b290693-bin-Linux-Ubuntu-24.04-x86_64-vulkan.zip",
            sha256: "e49466d0c0c5f985d9ca9f82c18bb55e8e02885c654210f918ca0c0098ea2829",
            size: 44_910_016,
        }),
        "rocm" => Some(RunnerPackage {
            backend: "rocm",
            url: "https://github.com/leejet/stable-diffusion.cpp/releases/download/master-782-b290693/sd-master-b290693-bin-Linux-Ubuntu-24.04-x86_64-rocm-7.13.0.zip",
            sha256: "f3915030ca2a70f9503baaa42ffc459fb11f237fbdfbb3747e03709122e190c7",
            size: 248_614_731,
        }),
        "cpu" => Some(RunnerPackage {
            backend: "cpu",
            url: "https://github.com/leejet/stable-diffusion.cpp/releases/download/master-782-b290693/sd-master-b290693-bin-Linux-Ubuntu-24.04-x86_64.zip",
            sha256: "16547f8ffb35547f9058e2ea831a2eb36cfcb99594043fc97ad2895c6c485aaf",
            size: 32_351_865,
        }),
        _ => None,
    };

    package
}

fn install_runner_package(app: &AppHandle, package: RunnerPackage) -> Result<(), String> {
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("Failed to resolve app data directory: {error}"))?;
    let runners_dir = app_data_dir.join("local-image-runners");
    std::fs::create_dir_all(&runners_dir)
        .map_err(|error| format!("Failed to create runtime directory: {error}"))?;
    let archive_path = runners_dir.join(format!("{}.download.zip", package.backend));
    download_verified_archive(
        package.url,
        package.sha256,
        Some(package.size),
        &archive_path,
    )?;

    let destination = runners_dir.join(package.backend);
    let staging = runners_dir.join(format!("{}.installing", package.backend));
    let _ = std::fs::remove_dir_all(&staging);
    extract_zip_archive(&archive_path, &staging)?;
    let _ = std::fs::remove_file(&archive_path);
    let _ = std::fs::remove_dir_all(&destination);
    std::fs::rename(&staging, &destination)
        .map_err(|error| format!("Failed to activate local runtime: {error}"))?;
    Ok(())
}

fn normalize_backend(value: Option<&str>) -> Result<String, String> {
    let backend = value.unwrap_or("auto").trim().to_ascii_lowercase();
    if ["auto", "vulkan", "cuda", "rocm", "metal", "cpu"].contains(&backend.as_str()) {
        Ok(backend)
    } else {
        Err(format!("Unsupported local image backend '{backend}'."))
    }
}

fn backend_priority(requested: &str) -> Vec<&str> {
    if requested != "auto" {
        return vec![requested];
    }
    if cfg!(target_os = "macos") {
        vec!["metal", "cpu"]
    } else {
        // Vulkan is the portable GPU path on PCs and supports AMD, NVIDIA, and Intel.
        vec!["vulkan", "cpu"]
    }
}

fn backend_runner_candidates(root: &Path, backend: &str) -> Vec<PathBuf> {
    let extension = if cfg!(target_os = "windows") {
        ".exe"
    } else {
        ""
    };
    let generic_names = ["sd-cli", "stable-diffusion", "sd", "stable-diffusion-cpp"];
    let mut candidates = Vec::new();
    for name in generic_names {
        candidates.push(root.join(format!("{name}-{backend}{extension}")));
        candidates.push(root.join(backend).join(format!("{name}{extension}")));
    }
    if backend == "cpu" {
        for name in generic_names {
            candidates.push(root.join(format!("{name}{extension}")));
        }
    }
    candidates
}

fn validate_existing_file(label: &str, path: &str) -> Result<(), String> {
    let path = Path::new(path);
    if !path.exists() {
        return Err(format!("{label} not found at {}", path.display()));
    }
    if !path.is_file() {
        return Err(format!("{label} is not a file: {}", path.display()));
    }
    Ok(())
}

fn first_gguf_in(dir: &Path) -> Option<PathBuf> {
    let mut found = Vec::new();
    collect_gguf_paths(dir, 0, &mut found);
    found.sort();
    found.into_iter().next()
}

fn collect_gguf_paths(dir: &Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth > 2 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_gguf_paths(&path, depth + 1, out);
        } else if path
            .extension()
            .map(|ext| ext.eq_ignore_ascii_case("gguf"))
            .unwrap_or(false)
        {
            out.push(path);
        }
    }
}

fn hf_cache_dir() -> Option<PathBuf> {
    if let Ok(hf_home) = std::env::var("HF_HOME") {
        return Some(PathBuf::from(hf_home));
    }
    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()?;
    Some(PathBuf::from(home).join(".cache").join("huggingface"))
}

fn local_relpath(file: &str) -> PathBuf {
    PathBuf::from(file.replace('\\', "/"))
}

fn sanitize_id(id: &str) -> String {
    id.chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' || ch == '.' {
                ch
            } else {
                '-'
            }
        })
        .collect()
}

fn validate_repo(repo: &str) -> Result<(), String> {
    if repo.contains("..") || repo.starts_with('/') || repo.starts_with('\\') || !repo.contains('/')
    {
        return Err("Invalid Hugging Face repo. Use owner/repo.".to_string());
    }
    Ok(())
}

fn validate_file(file: &str) -> Result<(), String> {
    if file.contains("..") || file.starts_with('/') || file.starts_with('\\') {
        return Err("Invalid Hugging Face file path.".to_string());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn infer_request() -> LocalImageInferRequest {
        LocalImageInferRequest {
            task_id: "test-task".to_string(),
            family: "enhancement".to_string(),
            prompt: "restore the photograph".to_string(),
            executable_path: None,
            backend: None,
            model_path: None,
            vae_path: None,
            text_encoder_path: None,
            clip_l_path: None,
            t5xxl_path: None,
            image_encoder_path: None,
            image_adapter_path: None,
            extra_args: None,
            input_image: None,
            input_mask: None,
            reference_images: Vec::new(),
            operation: None,
            intensity: None,
            scale_factor: None,
            guide_mode: None,
            structured_context: None,
            width: None,
            height: None,
        }
    }

    fn png_data_url(width: u32, height: u32) -> String {
        let image = image::RgbaImage::from_pixel(width, height, image::Rgba([12, 34, 56, 255]));
        let mut bytes = std::io::Cursor::new(Vec::new());
        image.write_to(&mut bytes, image::ImageFormat::Png).unwrap();
        format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes.into_inner())
        )
    }

    #[test]
    fn deserializes_extended_camel_case_infer_request() {
        let request: LocalImageInferRequest = serde_json::from_value(serde_json::json!({
            "taskId": "task",
            "family": "inpainting",
            "prompt": "edit",
            "referenceImages": ["data:image/png;base64,AA=="],
            "operation": "restore",
            "intensity": 0.75,
            "scaleFactor": 3,
            "guideMode": "heal",
            "structuredContext": "{\"mode\":\"relight\"}"
        }))
        .unwrap();

        assert_eq!(request.reference_images.len(), 1);
        assert_eq!(request.operation.as_deref(), Some("restore"));
        assert_eq!(request.intensity, Some(0.75));
        assert_eq!(request.scale_factor, Some(3.0));
        assert_eq!(request.guide_mode.as_deref(), Some("heal"));
        assert_eq!(
            request.structured_context.as_deref(),
            Some("{\"mode\":\"relight\"}")
        );
    }

    #[test]
    fn image_edit_args_use_exact_reference_paths_and_bounded_strength() {
        let root = std::env::temp_dir().join(format!(
            "vision-goblin-image-args-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let reference = png_data_url(2, 1);
        let expected = decode_data_url(&reference).unwrap();
        let mask = "data:image/png;base64,AQIDBA==".to_string();
        let mut request = infer_request();
        request.family = "inpainting".to_string();
        request.input_image = Some(png_data_url(2, 1));
        request.input_mask = Some(mask.clone());
        request.reference_images = vec![reference];
        request.intensity = Some(1.7);

        let args = build_sd_args(
            &request,
            Path::new("model.gguf"),
            &root.join("output.png"),
            &root,
        )
        .unwrap();
        let reference_path = root.join("reference-0.png");

        assert!(args
            .windows(2)
            .any(|pair| { pair == ["-r", reference_path.to_string_lossy().as_ref()] }));
        assert!(args.windows(2).any(|pair| pair == ["--strength", "1"]));
        assert_eq!(std::fs::read(reference_path).unwrap(), expected);
        assert_eq!(
            std::fs::read(root.join("mask.png")).unwrap(),
            decode_data_url(&mask).unwrap()
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn strength_is_only_added_to_image_conditioned_workflows() {
        assert_eq!(bounded_strength(Some(-0.2)), Some(0.0));
        assert_eq!(bounded_strength(Some(0.65)), Some(0.65));
        assert_eq!(bounded_strength(Some(2.0)), Some(1.0));
        assert_eq!(bounded_strength(Some(f32::NAN)), None);

        let mut request = infer_request();
        request.family = "generation".to_string();
        let args = build_sd_args(
            &request,
            Path::new("model.gguf"),
            Path::new("output.png"),
            Path::new("."),
        )
        .unwrap();
        assert!(!args.iter().any(|arg| arg == "--strength"));
    }

    #[test]
    fn prompt_context_is_added_once_and_can_be_redacted_from_diagnostics() {
        let prompt = effective_prompt(
            "repair the selected area",
            Some("heal"),
            Some("{\"mode\":\"relight\",\"secret\":\"value\"}"),
        );
        assert!(prompt.contains("heal"));
        assert!(prompt.to_lowercase().contains("structured context"));
        assert!(prompt.contains("secret"));

        let repeated = effective_prompt(&prompt, Some("heal"), Some("secret"));
        assert_eq!(repeated.matches("heal").count(), 1);
        assert_eq!(repeated.matches("secret").count(), 1);

        let diagnostic = redact_sensitive_text(
            "runner failed while parsing secret and heal",
            &["secret", "heal"],
        );
        assert!(!diagnostic.contains("secret"));
        assert!(!diagnostic.contains("heal"));
    }

    #[test]
    fn deterministic_upscale_writes_the_requested_real_dimensions() {
        let root =
            std::env::temp_dir().join(format!("vision-goblin-upscale-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let output = root.join("output.png");

        let dimensions = resize_data_url_to_png(&png_data_url(3, 2), 2.5, &output).unwrap();
        let decoded = image::image_dimensions(&output).unwrap();

        assert_eq!(dimensions, (8, 5));
        assert_eq!(decoded, dimensions);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn temp_directory_guard_cleans_up_on_drop() {
        let root =
            std::env::temp_dir().join(format!("vision-goblin-cleanup-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        {
            let guard = TempDirGuard::create(root.clone()).unwrap();
            std::fs::write(guard.path().join("artifact"), b"temporary").unwrap();
            assert!(root.exists());
        }
        assert!(!root.exists());
    }

    #[test]
    fn auto_prefers_the_portable_gpu_backend_for_the_platform() {
        let priority = backend_priority("auto");
        if cfg!(target_os = "macos") {
            assert_eq!(priority, vec!["metal", "cpu"]);
        } else {
            assert_eq!(priority, vec!["vulkan", "cpu"]);
        }
    }

    #[test]
    fn explicit_backend_only_searches_that_backend() {
        assert_eq!(backend_priority("cuda"), vec!["cuda"]);
        assert_eq!(backend_priority("rocm"), vec!["rocm"]);
    }

    #[test]
    fn automatic_runtime_package_matches_the_platform_gpu_default() {
        let package = runner_package("auto").unwrap();
        if cfg!(target_os = "macos") {
            assert_eq!(package.backend, "metal");
        } else {
            assert_eq!(package.backend, "vulkan");
        }
        assert!(package
            .url
            .starts_with("https://github.com/leejet/stable-diffusion.cpp/"));
        assert_eq!(package.sha256.len(), 64);
        assert!(package.size > 1_000_000);
    }

    #[test]
    fn gguf_models_use_the_standalone_diffusion_model_flag() {
        assert_eq!(
            main_model_flag(Path::new("z-image-q4.gguf")),
            "--diffusion-model"
        );
        assert_eq!(main_model_flag(Path::new("sdxl.safetensors")), "-m");
    }

    #[test]
    fn resolves_backend_suffixed_packaged_runner() {
        let root =
            std::env::temp_dir().join(format!("vision-goblin-runner-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let extension = if cfg!(target_os = "windows") {
            ".exe"
        } else {
            ""
        };
        let runner = root.join(format!("sd-vulkan{extension}"));
        std::fs::write(&runner, b"test").unwrap();

        let resolved = resolve_runner_with_roots(None, "auto", vec![root.clone()]).unwrap();

        assert_eq!(resolved.path, runner);
        assert_eq!(resolved.backend, "vulkan");
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn custom_runner_overrides_packaged_backend_resolution() {
        let runner = std::env::temp_dir().join(format!(
            "vision-goblin-custom-runner-{}{}",
            std::process::id(),
            if cfg!(target_os = "windows") {
                ".exe"
            } else {
                ""
            }
        ));
        std::fs::write(&runner, b"test").unwrap();

        let resolved =
            resolve_runner_with_roots(Some(runner.to_str().unwrap()), "auto", Vec::new()).unwrap();

        assert_eq!(resolved.path, runner);
        assert_eq!(resolved.backend, "custom");
        std::fs::remove_file(runner).unwrap();
    }
}
