mod catalog;
mod coordinator;
#[allow(dead_code)]
// Implementations consume the full request/artifact contract once engines are linked.
mod dto;
#[allow(dead_code)] // The registry is the extension point for forthcoming ONNX/VLM engines.
mod engine;
mod installer;
mod llama_server;
mod manifest;
mod sam;

use coordinator::LocalAiCoordinator;
use dto::{
    CapabilityStatus, InstallablePackIds, LocalAiError, LocalAiExecuteRequest,
    LocalAiExecuteResponse,
};
use manifest::CapabilityPackManifest;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

const CAPABILITY_INSTALL_PROGRESS_EVENT: &str = "local-ai-capability-pack-install-progress";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CapabilityInstallProgress {
    pack_id: String,
    artifact_file_name: String,
    downloaded: u64,
    total: u64,
    status: String,
}

pub struct LocalAiState {
    coordinator: Arc<LocalAiCoordinator>,
    packs_dir: PathBuf,
}

impl LocalAiState {
    pub fn new(packs_dir: PathBuf) -> Self {
        Self {
            coordinator: Arc::new(LocalAiCoordinator::new(packs_dir.clone())),
            packs_dir,
        }
    }
}

#[tauri::command]
pub async fn local_ai_execute(
    request: LocalAiExecuteRequest,
    state: State<'_, LocalAiState>,
) -> Result<LocalAiExecuteResponse, LocalAiError> {
    let family = request.family;
    let coordinator = state.coordinator.clone();
    tauri::async_runtime::spawn_blocking(move || coordinator.execute(request))
        .await
        .map_err(|error| LocalAiError::ExecutionFailed {
            family,
            retryable: true,
            message: format!("Local AI execution task panicked: {error}"),
        })?
}

#[tauri::command]
pub fn local_ai_capabilities(state: State<'_, LocalAiState>) -> Vec<CapabilityStatus> {
    state.coordinator.capabilities()
}

#[tauri::command]
pub fn local_ai_installable_pack_ids() -> Vec<InstallablePackIds> {
    coordinator::installable_pack_ids()
}

#[tauri::command]
pub fn local_ai_capability_pack_catalog(
    backend: Option<String>,
) -> Result<Vec<CapabilityPackManifest>, LocalAiError> {
    catalog::catalog(backend.as_deref()).map_err(|message| LocalAiError::InvalidRequest { message })
}

#[tauri::command]
pub async fn local_ai_capability_pack_install(
    pack_id: String,
    backend: Option<String>,
    license_accepted: bool,
    app: AppHandle,
    state: State<'_, LocalAiState>,
) -> Result<Vec<CapabilityStatus>, LocalAiError> {
    let manifest = catalog::find(&pack_id, backend.as_deref())
        .map_err(|message| LocalAiError::InvalidRequest { message })?;
    let packs_dir = state.packs_dir.clone();
    let task_manifest = manifest.clone();
    let progress_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut last_emit = Instant::now() - Duration::from_millis(250);
        installer::install_with_progress(
            &packs_dir,
            &task_manifest,
            license_accepted,
            &mut |downloaded, total, artifact| {
                if downloaded < total && last_emit.elapsed() < Duration::from_millis(200) {
                    return;
                }
                last_emit = Instant::now();
                let _ = progress_app.emit(
                    CAPABILITY_INSTALL_PROGRESS_EVENT,
                    CapabilityInstallProgress {
                        pack_id: task_manifest.id.clone(),
                        artifact_file_name: artifact.file_name.clone(),
                        downloaded,
                        total,
                        status: "downloading".to_string(),
                    },
                );
            },
        )
    })
    .await
    .map_err(|error| LocalAiError::PackInstallFailed {
        pack_id: pack_id.clone(),
        message: format!("Capability pack install task panicked: {error}"),
    })?;
    let status = if result.is_ok() { "done" } else { "error" };
    let total = manifest
        .artifacts
        .iter()
        .map(|artifact| artifact.size_bytes)
        .sum();
    let _ = app.emit(
        CAPABILITY_INSTALL_PROGRESS_EVENT,
        CapabilityInstallProgress {
            pack_id: pack_id.clone(),
            artifact_file_name: String::new(),
            downloaded: total,
            total,
            status: status.to_string(),
        },
    );
    result?;
    Ok(state.coordinator.capabilities())
}

#[cfg(test)]
mod tests;
