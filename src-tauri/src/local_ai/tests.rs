use super::catalog::{capability_pack, segmentation_pack, QWEN_PACK_ID, SEGMENTATION_PACK_ID};
use super::coordinator::LocalAiCoordinator;
use super::dto::{LocalAiArtifact, LocalAiError, LocalAiExecuteRequest, LocalAiFamily};
use super::installer::{
    install_with_downloader, install_with_downloader_and_progress, read_verified_manifest,
    ArtifactDownloader,
};
use super::llama_server::{build_chat_request, parse_chat_completion};
use super::manifest::{ArtifactKind, InstallMethod, PackArtifact};
use super::sam::{encode_binary_mask, parse_normalized_box, NormalizedBox};
use crate::package_install::extract_zip_archive;
use serde_json::json;
use std::io::Write;
use std::path::PathBuf;

fn temp_path(name: &str) -> PathBuf {
    std::env::temp_dir().join(format!(
        "vision-goblin-local-ai-{name}-{}-{:?}",
        std::process::id(),
        std::thread::current().id()
    ))
}

#[test]
fn request_and_artifact_dtos_use_the_frontend_contract() {
    let request: LocalAiExecuteRequest = serde_json::from_value(json!({
        "taskId": "caption-1", "family": "captioning", "prompt": "Describe this",
        "inputImage": "data:image/png;base64,AA==", "width": 32, "height": 24,
        "mode": "brief", "schemaVersion": "f4.2/v2", "preferredModel": "qwen"
    }))
    .unwrap();
    assert_eq!(request.task_id, "caption-1");
    assert_eq!(request.family, LocalAiFamily::Captioning);
    let artifact = LocalAiArtifact::Text {
        role: super::dto::TextRole::Caption,
        text: "A goblin".into(),
    };
    assert_eq!(
        serde_json::to_value(artifact).unwrap(),
        json!({"kind":"text","role":"caption","text":"A goblin"})
    );
}

#[test]
fn curated_qwen_pack_contains_only_the_pinned_artifacts() {
    let manifest = capability_pack("auto").unwrap();
    assert_eq!(manifest.id, QWEN_PACK_ID);
    assert_eq!(
        manifest.families,
        vec![LocalAiFamily::Captioning, LocalAiFamily::TextReplacement]
    );
    assert_eq!(manifest.artifacts.len(), 3);
    let model = manifest
        .artifacts
        .iter()
        .find(|artifact| artifact.kind == ArtifactKind::Model)
        .unwrap();
    assert_eq!(model.size_bytes, 1_107_409_952);
    assert_eq!(
        model.sha256,
        "089d75c52f4b7ffc56ba998ffc50aae89fcafc755f9e7208aacca281dca6c2ae"
    );
    assert_eq!(model.install_method, InstallMethod::Raw);
    assert!(model.url.contains(
        "/resolve/52d6c8ffea26cc873ac5ad116f8631268d7eb503/Qwen3VL-2B-Instruct-Q4_K_M.gguf?download=true"
    ));
    let mmproj = manifest
        .artifacts
        .iter()
        .find(|artifact| artifact.kind == ArtifactKind::Mmproj)
        .unwrap();
    assert_eq!(mmproj.size_bytes, 445_053_216);
    assert_eq!(
        mmproj.sha256,
        "f9a68fabba69c3b81e153367b2c7521030b0fa8bb0de400c9599c8e6725f9c82"
    );
    let runtime = manifest
        .artifacts
        .iter()
        .find(|artifact| artifact.kind == ArtifactKind::Runtime)
        .unwrap();
    #[cfg(target_os = "windows")]
    assert_eq!(
        (runtime.size_bytes, runtime.sha256.as_str()),
        (
            28_301_394,
            "a889aa51fd324f3b0dd4fb800d2c40ae3c7d236ff5ffe46e15c1b78acd94ce33"
        )
    );
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    assert_eq!(
        (runtime.size_bytes, runtime.sha256.as_str()),
        (
            11_229_097,
            "7a3cd0589a65795c1ec17c0531b353c3539c8c59fb13829e89198d5dfa3aec87"
        )
    );
    assert_eq!(manifest.licenses[0].spdx_id, "Apache-2.0");
    assert_eq!(manifest.licenses[1].spdx_id, "MIT");
    manifest.validate().unwrap();

    let mut unsafe_manifest = manifest.clone();
    unsafe_manifest.artifacts[0].url =
        "https://example.test/resolve/52d6c8ffea26cc873ac5ad116f8631268d7eb503/model.gguf?download=true"
            .to_string();
    assert!(unsafe_manifest.validate().is_err());
}

#[test]
fn qwen_localization_parser_accepts_only_strict_normalized_boxes() {
    let parsed = parse_normalized_box(r#"{"box":[0.125,0.25,0.75,0.875]}"#).unwrap();
    assert_eq!(
        parsed,
        NormalizedBox::new(0.125, 0.25, 0.75, 0.875).unwrap()
    );
    assert_eq!(parsed.model_coordinates(), [128.0, 256.0, 768.0, 896.0]);
    for invalid in [
        r#"```json\n{"box":[0.1,0.2,0.8,0.9]}\n```"#,
        r#"{"box":[10,20,80,90]}"#,
        r#"{"box":[0.8,0.2,0.1,0.9]}"#,
        r#"{"box":[0.1,0.2,0.8,0.9],"label":"subject"}"#,
        r#"{"boxes":[[0.1,0.2,0.8,0.9]]}"#,
    ] {
        assert!(parse_normalized_box(invalid).is_err(), "accepted {invalid}");
    }
}

#[test]
fn curated_segmentation_pack_is_pinned_and_depends_on_qwen() {
    let manifest = segmentation_pack().unwrap();
    assert_eq!(manifest.id, SEGMENTATION_PACK_ID);
    assert_eq!(manifest.families, vec![LocalAiFamily::Segmentation]);
    assert_eq!(manifest.dependencies, vec![QWEN_PACK_ID]);
    assert!(manifest.provenance.contains("onnx-community"));
    assert_eq!(manifest.artifacts.len(), 4);
    let expected = [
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
    for (name, size, sha) in expected {
        let artifact = manifest
            .artifacts
            .iter()
            .find(|item| item.file_name == name)
            .unwrap();
        assert_eq!((artifact.size_bytes, artifact.sha256.as_str()), (size, sha));
        assert!(artifact
            .url
            .contains("/resolve/814a066640debee5a91e70aa401fb8e17e030503/onnx/"));
    }
    assert_eq!(manifest.licenses[0].spdx_id, "Apache-2.0");
    assert!(manifest.licenses[0].name.contains("Meta SAM 2.1"));
    manifest.validate().unwrap();
}

#[test]
fn binary_mask_png_preserves_dimensions_and_supports_inversion() {
    let logits = [-1.0, 0.2, 2.0, -0.1, 0.0, 4.0];
    let normal = encode_binary_mask(&logits, 3, 2, false).unwrap();
    let inverted = encode_binary_mask(&logits, 3, 2, true).unwrap();
    for (png, expected) in [
        (&normal, vec![0, 255, 255, 0, 0, 255]),
        (&inverted, vec![255, 0, 0, 255, 255, 0]),
    ] {
        let decoded = image::load_from_memory(png).unwrap().to_luma8();
        assert_eq!(decoded.dimensions(), (3, 2));
        assert_eq!(decoded.into_raw(), expected);
    }
}

#[cfg(target_os = "windows")]
#[test]
fn curated_qwen_cpu_runtime_matches_the_pinned_release() {
    let manifest = capability_pack("cpu").unwrap();
    let runtime = manifest
        .artifacts
        .iter()
        .find(|artifact| artifact.kind == ArtifactKind::Runtime)
        .unwrap();
    assert_eq!(runtime.file_name, "llama-b6907-bin-win-cpu-x64.zip");
    assert_eq!(runtime.size_bytes, 14_565_352);
    assert_eq!(
        runtime.sha256,
        "92d5b71fda1035ce5f65ed823568e0905bfe6fff4f7d142f550bceb06ac09dfd"
    );
}

#[test]
fn chat_request_uses_openai_multimodal_content() {
    let request = build_chat_request("Describe it", "data:image/png;base64,AA==", 128);
    assert_eq!(request["stream"], false);
    assert_eq!(request["max_tokens"], 128);
    assert_eq!(
        request["messages"][0]["content"][1]["image_url"]["url"],
        "data:image/png;base64,AA=="
    );
}

#[test]
fn chat_completion_parser_extracts_content_and_rejects_bad_shapes() {
    assert_eq!(
        parse_chat_completion(br#"{"choices":[{"message":{"content":"caption"}}]}"#).unwrap(),
        "caption"
    );
    assert!(parse_chat_completion(br#"{"choices":[]}"#).is_err());
}

#[test]
fn text_replacement_output_must_be_json() {
    let valid = parse_chat_completion(
        br#"{"choices":[{"message":{"content":"{\"schemaVersion\":\"f4.2/v2\"}"}}]}"#,
    )
    .unwrap();
    assert!(serde_json::from_str::<serde_json::Value>(&valid).is_ok());
    let invalid =
        parse_chat_completion(br#"{"choices":[{"message":{"content":"not json"}}]}"#).unwrap();
    assert!(serde_json::from_str::<serde_json::Value>(&invalid).is_err());
}

#[test]
fn missing_pack_returns_typed_curated_pack_error() {
    let root = temp_path("missing-pack");
    let coordinator = LocalAiCoordinator::new(root.clone());
    let error = coordinator
        .execute(LocalAiExecuteRequest {
            task_id: "caption-1".into(),
            family: LocalAiFamily::Captioning,
            prompt: String::new(),
            input_image: Some("data:image/png;base64,AA==".into()),
            input_mask: None,
            width: None,
            height: None,
            mode: None,
            schema_version: None,
            preferred_model: None,
        })
        .unwrap_err();
    assert!(matches!(error, LocalAiError::MissingCapabilityPack { .. }));
    assert_eq!(
        serde_json::to_value(error).unwrap()["requiredPackIds"],
        json!([QWEN_PACK_ID])
    );
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn archive_extraction_rejects_parent_traversal() {
    let root = temp_path("unsafe-archive");
    std::fs::create_dir_all(&root).unwrap();
    let archive_path = root.join("unsafe.zip");
    let file = std::fs::File::create(&archive_path).unwrap();
    let mut archive = zip::ZipWriter::new(file);
    archive
        .start_file("../escaped.txt", zip::write::SimpleFileOptions::default())
        .unwrap();
    archive.write_all(b"escaped").unwrap();
    archive.finish().unwrap();
    assert!(extract_zip_archive(&archive_path, &root.join("extract"))
        .unwrap_err()
        .contains("unsafe path"));
    let _ = std::fs::remove_dir_all(root);
}

struct SparseMockDownloader;

impl ArtifactDownloader for SparseMockDownloader {
    fn download(
        &self,
        artifact: &PackArtifact,
        destination: &std::path::Path,
        on_progress: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<(), String> {
        if let Some(parent) = destination.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        if artifact.install_method == InstallMethod::Raw {
            let file = std::fs::File::create(destination).map_err(|error| error.to_string())?;
            file.set_len(artifact.size_bytes)
                .map_err(|error| error.to_string())?;
        } else {
            let file = std::fs::File::create(destination).map_err(|error| error.to_string())?;
            let mut archive = zip::ZipWriter::new(file);
            let executable = if cfg!(target_os = "windows") {
                "llama-server.exe"
            } else {
                "llama-server"
            };
            archive
                .start_file(executable, zip::write::SimpleFileOptions::default())
                .map_err(|error| error.to_string())?;
            archive
                .write_all(b"mock")
                .map_err(|error| error.to_string())?;
            archive.finish().map_err(|error| error.to_string())?;
        }
        on_progress(artifact.size_bytes, Some(artifact.size_bytes));
        Ok(())
    }
}

#[test]
fn injected_installer_atomically_activates_a_curated_multi_artifact_pack() {
    let root = temp_path("mock-install");
    let manifest = capability_pack("auto").unwrap();
    install_with_downloader(&root, &manifest, false, &SparseMockDownloader).unwrap();
    let installed = root.join(&manifest.id).join(&manifest.version);

    assert_eq!(read_verified_manifest(&installed).unwrap(), manifest);
    assert!(installed.join("runtime").exists());
    assert!(!root.join(&manifest.id).join(".installing").exists());
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn installer_reports_cumulative_verified_artifact_progress() {
    let root = temp_path("mock-install-progress");
    let manifest = capability_pack("auto").unwrap();
    let expected_total = manifest
        .artifacts
        .iter()
        .map(|artifact| artifact.size_bytes)
        .sum();
    let mut updates = Vec::new();

    install_with_downloader_and_progress(
        &root,
        &manifest,
        false,
        &SparseMockDownloader,
        &mut |downloaded, total, artifact| {
            updates.push((downloaded, total, artifact.file_name.clone()));
        },
    )
    .unwrap();

    assert_eq!(updates.last().map(|update| update.0), Some(expected_total));
    assert!(updates.iter().all(|update| update.1 == expected_total));
    assert!(updates.windows(2).all(|pair| pair[0].0 <= pair[1].0));
    let _ = std::fs::remove_dir_all(root);
}

struct FailingDownloader;

impl ArtifactDownloader for FailingDownloader {
    fn download(
        &self,
        _: &PackArtifact,
        _: &std::path::Path,
        _: &mut dyn FnMut(u64, Option<u64>),
    ) -> Result<(), String> {
        Err("injected download failure".to_string())
    }
}

#[test]
fn failed_install_never_exposes_a_partial_pack() {
    let root = temp_path("failed-install");
    let manifest = capability_pack("auto").unwrap();
    assert!(install_with_downloader(&root, &manifest, false, &FailingDownloader).is_err());
    assert!(!root.join(&manifest.id).join(&manifest.version).exists());
    let _ = std::fs::remove_dir_all(root);
}

#[test]
fn segmentation_readiness_requires_sam_and_qwen_packs() {
    let root = temp_path("segmentation-readiness");
    let sam = segmentation_pack().unwrap();
    install_with_downloader(&root, &sam, false, &SparseMockDownloader).unwrap();
    let coordinator = LocalAiCoordinator::new(root.clone());
    let status = coordinator
        .capabilities()
        .into_iter()
        .find(|status| status.family == LocalAiFamily::Segmentation)
        .unwrap();
    assert!(!status.ready);
    assert_eq!(
        status.installed_pack_id.as_deref(),
        Some(SEGMENTATION_PACK_ID)
    );

    let qwen = capability_pack("cpu").unwrap();
    install_with_downloader(&root, &qwen, false, &SparseMockDownloader).unwrap();
    let coordinator = LocalAiCoordinator::new(root.clone());
    let status = coordinator
        .capabilities()
        .into_iter()
        .find(|status| status.family == LocalAiFamily::Segmentation)
        .unwrap();
    assert!(status.ready);
    let _ = std::fs::remove_dir_all(root);
}
