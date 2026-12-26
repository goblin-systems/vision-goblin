use super::dto::LocalAiFamily;
use super::manifest::{
    ArtifactKind, CapabilityPackManifest, InstallMethod, LicenseMetadata, PackArtifact,
};

pub const QWEN_PACK_ID: &str = "qwen3-vl-2b-instruct-q4-k-m";
pub const SEGMENTATION_PACK_ID: &str = "sam2.1-hiera-tiny-onnx";
const QWEN_COMMIT: &str = "52d6c8ffea26cc873ac5ad116f8631268d7eb503";
const SAM_COMMIT: &str = "814a066640debee5a91e70aa401fb8e17e030503";
const LLAMA_VERSION: &str = "b6907";

pub fn catalog(backend: Option<&str>) -> Result<Vec<CapabilityPackManifest>, String> {
    Ok(vec![
        capability_pack(backend.unwrap_or("auto"))?,
        segmentation_pack()?,
    ])
}

pub fn find(pack_id: &str, backend: Option<&str>) -> Result<CapabilityPackManifest, String> {
    match pack_id {
        QWEN_PACK_ID => capability_pack(backend.unwrap_or("auto")),
        SEGMENTATION_PACK_ID => segmentation_pack(),
        _ => Err(format!("Unknown local AI capability pack '{pack_id}'.")),
    }
}

pub fn capability_pack(backend: &str) -> Result<CapabilityPackManifest, String> {
    let runtime = runtime_artifact(backend)?;
    let manifest = CapabilityPackManifest {
        schema_version: 2,
        id: QWEN_PACK_ID.to_string(),
        version: format!("{QWEN_COMMIT}-{LLAMA_VERSION}-{}", runtime.0),
        families: vec![LocalAiFamily::Captioning, LocalAiFamily::TextReplacement],
        model: "Qwen3-VL-2B-Instruct-Q4_K_M".to_string(),
        dependencies: Vec::new(),
        provenance: "Official Qwen GGUF model executed by pinned llama.cpp.".to_string(),
        artifacts: vec![
            PackArtifact {
                kind: ArtifactKind::Model,
                install_method: InstallMethod::Raw,
                file_name: "Qwen3VL-2B-Instruct-Q4_K_M.gguf".to_string(),
                url: format!(
                    "https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF/resolve/{QWEN_COMMIT}/Qwen3VL-2B-Instruct-Q4_K_M.gguf?download=true"
                ),
                sha256: "089d75c52f4b7ffc56ba998ffc50aae89fcafc755f9e7208aacca281dca6c2ae".to_string(),
                size_bytes: 1_107_409_952,
                license_id: "qwen".to_string(),
            },
            PackArtifact {
                kind: ArtifactKind::Mmproj,
                install_method: InstallMethod::Raw,
                file_name: "mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf".to_string(),
                url: format!(
                    "https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF/resolve/{QWEN_COMMIT}/mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf?download=true"
                ),
                sha256: "f9a68fabba69c3b81e153367b2c7521030b0fa8bb0de400c9599c8e6725f9c82".to_string(),
                size_bytes: 445_053_216,
                license_id: "qwen".to_string(),
            },
            runtime.1,
        ],
        licenses: vec![
            LicenseMetadata {
                id: "qwen".to_string(),
                name: "Qwen3-VL Apache License 2.0".to_string(),
                spdx_id: "Apache-2.0".to_string(),
                url: "https://www.apache.org/licenses/LICENSE-2.0".to_string(),
                requires_acceptance: false,
            },
            LicenseMetadata {
                id: "llama.cpp".to_string(),
                name: "llama.cpp MIT License".to_string(),
                spdx_id: "MIT".to_string(),
                url: "https://github.com/ggml-org/llama.cpp/blob/b6907/LICENSE".to_string(),
                requires_acceptance: false,
            },
        ],
    };
    manifest.validate()?;
    Ok(manifest)
}

pub fn segmentation_pack() -> Result<CapabilityPackManifest, String> {
    let files = [
        (
            "vision_encoder.onnx",
            354_238,
            "4f30aacd3aaefbca81a0b7fe4c1fc96345570ea0a6f80ced599493d1b3be2e8c",
        ),
        (
            "vision_encoder.onnx_data",
            134_084_864,
            "e83df9866a5afe68ea7f0f721f18f65137fc3acbf0da1c74e946d363e09c69cc",
        ),
        (
            "prompt_encoder_mask_decoder.onnx",
            213_114,
            "874414704c5d686db7d206a35f6e15d26563d50c8c4468fccc6739bd7e491dcf",
        ),
        (
            "prompt_encoder_mask_decoder.onnx_data",
            20_958_208,
            "e9874d900dd4134ed60eab1e97910327c2419e0b2954485d8fd6e7f1a1470f47",
        ),
    ];
    let manifest = CapabilityPackManifest {
        schema_version: 2,
        id: SEGMENTATION_PACK_ID.to_string(),
        version: SAM_COMMIT.to_string(),
        families: vec![LocalAiFamily::Segmentation],
        model: "SAM 2.1 Hiera Tiny ONNX".to_string(),
        dependencies: vec![QWEN_PACK_ID.to_string()],
        provenance: "Community ONNX conversion by onnx-community of Meta SAM 2.1 Hiera Tiny; pinned to the disclosed Hugging Face conversion commit.".to_string(),
        artifacts: files
            .into_iter()
            .map(|(file_name, size_bytes, sha256)| PackArtifact {
                kind: ArtifactKind::Model,
                install_method: InstallMethod::Raw,
                file_name: file_name.to_string(),
                url: format!("https://huggingface.co/onnx-community/sam2.1-hiera-tiny-ONNX/resolve/{SAM_COMMIT}/onnx/{file_name}?download=true"),
                sha256: sha256.to_string(),
                size_bytes,
                license_id: "sam-2.1".to_string(),
            })
            .collect(),
        licenses: vec![LicenseMetadata {
            id: "sam-2.1".to_string(),
            name: "Meta SAM 2.1 Apache License 2.0".to_string(),
            spdx_id: "Apache-2.0".to_string(),
            url: "https://www.apache.org/licenses/LICENSE-2.0".to_string(),
            requires_acceptance: false,
        }],
    };
    manifest.validate()?;
    Ok(manifest)
}

fn runtime_artifact(backend: &str) -> Result<(&'static str, PackArtifact), String> {
    let selected = platform_runtime(backend)?;
    Ok((
        selected.0,
        PackArtifact {
            kind: ArtifactKind::Runtime,
            install_method: InstallMethod::Zip,
            file_name: selected.1.to_string(),
            url: format!(
                "https://github.com/ggml-org/llama.cpp/releases/download/{LLAMA_VERSION}/{}",
                selected.1
            ),
            sha256: selected.3.to_string(),
            size_bytes: selected.2,
            license_id: "llama.cpp".to_string(),
        },
    ))
}

#[cfg(target_os = "windows")]
fn platform_runtime(
    backend: &str,
) -> Result<(&'static str, &'static str, u64, &'static str), String> {
    match backend.to_ascii_lowercase().as_str() {
        "auto" | "vulkan" => Ok((
            "vulkan",
            "llama-b6907-bin-win-vulkan-x64.zip",
            28_301_394,
            "a889aa51fd324f3b0dd4fb800d2c40ae3c7d236ff5ffe46e15c1b78acd94ce33",
        )),
        "cpu" => Ok((
            "cpu",
            "llama-b6907-bin-win-cpu-x64.zip",
            14_565_352,
            "92d5b71fda1035ce5f65ed823568e0905bfe6fff4f7d142f550bceb06ac09dfd",
        )),
        value => return Err(format!("Unsupported Qwen runtime backend '{value}'.")),
    }
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
fn platform_runtime(
    backend: &str,
) -> Result<(&'static str, &'static str, u64, &'static str), String> {
    match backend.to_ascii_lowercase().as_str() {
        "auto" | "metal" => Ok((
            "metal",
            "llama-b6907-bin-macos-arm64.zip",
            11_229_097,
            "7a3cd0589a65795c1ec17c0531b353c3539c8c59fb13829e89198d5dfa3aec87",
        )),
        value => return Err(format!("Unsupported Qwen runtime backend '{value}'.")),
    }
}

#[cfg(not(any(
    target_os = "windows",
    all(target_os = "macos", target_arch = "aarch64")
)))]
fn platform_runtime(
    backend: &str,
) -> Result<(&'static str, &'static str, u64, &'static str), String> {
    Err(format!(
        "No pinned llama.cpp b6907 runtime is available for this platform (requested '{backend}')."
    ))
}
