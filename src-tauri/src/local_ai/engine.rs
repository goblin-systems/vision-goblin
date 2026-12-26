use super::dto::{
    JsonMimeType, JsonRole, LocalAiArtifact, LocalAiError, LocalAiExecuteRequest,
    LocalAiExecuteResponse, LocalAiFamily, TextRole,
};
use super::llama_server::LlamaServerManager;
use super::manifest::CapabilityPackManifest;
use super::sam::{parse_normalized_box, NormalizedBox};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;

pub trait LocalAiEngine: Send + Sync {
    fn execute(
        &self,
        request: &LocalAiExecuteRequest,
        manifest: &CapabilityPackManifest,
        pack_dir: &Path,
    ) -> Result<LocalAiExecuteResponse, LocalAiError>;
}

#[derive(Default)]
pub struct EngineRegistry {
    engines: HashMap<LocalAiFamily, Arc<dyn LocalAiEngine>>,
}

impl EngineRegistry {
    pub fn register(&mut self, family: LocalAiFamily, engine: Arc<dyn LocalAiEngine>) {
        self.engines.insert(family, engine);
    }

    pub fn get(&self, family: LocalAiFamily) -> Option<&Arc<dyn LocalAiEngine>> {
        self.engines.get(&family)
    }
}

pub struct QwenVlEngine {
    server: Arc<LlamaServerManager>,
}

impl QwenVlEngine {
    pub fn new(server: Arc<LlamaServerManager>) -> Self {
        Self { server }
    }

    pub fn localize(
        &self,
        pack_dir: &Path,
        manifest: &CapabilityPackManifest,
        image: &str,
        target: &str,
    ) -> Result<NormalizedBox, String> {
        let prompt = format!(
            "Locate {target} in the image. Return ONLY strict JSON in exactly this form: {{\"box\":[x1,y1,x2,y2]}}. Coordinates must be finite decimal numbers normalized to 0..1, with x1 < x2 and y1 < y2. No Markdown, label, or extra keys."
        );
        let response = self
            .server
            .complete(pack_dir, manifest, &prompt, &[image], 96)?;
        parse_normalized_box(response.trim())
    }
}

impl LocalAiEngine for QwenVlEngine {
    fn execute(
        &self,
        request: &LocalAiExecuteRequest,
        manifest: &CapabilityPackManifest,
        pack_dir: &Path,
    ) -> Result<LocalAiExecuteResponse, LocalAiError> {
        let image = request
            .input_image
            .as_deref()
            .filter(|value| value.starts_with("data:image/"))
            .ok_or_else(|| LocalAiError::InvalidRequest {
                message: "Qwen3-VL requires inputImage as an image data URL.".to_string(),
            })?;
        let (prompt, images, max_tokens) = match request.family {
            LocalAiFamily::Captioning => {
                let detail = request.mode.as_deref().unwrap_or("detailed");
                let user_prompt = if request.prompt.trim().is_empty() {
                    "Describe the image accurately.".to_string()
                } else {
                    request.prompt.trim().to_string()
                };
                (
                    format!(
                        "Provide a {detail} factual caption for this image. {user_prompt} Return only the caption text."
                    ),
                    vec![image],
                    384,
                )
            }
            LocalAiFamily::TextReplacement => {
                if request.schema_version.as_deref().unwrap_or("f4.2/v2") != "f4.2/v2" {
                    return Err(LocalAiError::InvalidRequest {
                        message: "Local text replacement supports schemaVersion f4.2/v2 only."
                            .to_string(),
                    });
                }
                if request
                    .input_mask
                    .as_deref()
                    .is_some_and(|value| !value.starts_with("data:image/"))
                {
                    return Err(LocalAiError::InvalidRequest {
                        message: "inputMask must be an image data URL when provided.".to_string(),
                    });
                }
                let mask_note = if request.input_mask.is_some() {
                    " The second image is the replacement mask; only reconstruct text in its white region."
                } else {
                    ""
                };
                let mut images = vec![image];
                if let Some(mask) = request
                    .input_mask
                    .as_deref()
                    .filter(|value| value.starts_with("data:image/"))
                {
                    images.push(mask);
                }
                (
                    format!(
                        "Analyze the image for editable text reconstruction.{} Follow this instruction: {} Return ONLY one valid JSON object using the strict f4.2/v2 schema. The root schemaVersion must be the literal string \"f4.2/v2\". Do not use Markdown fences or commentary.",
                        mask_note,
                        request.prompt.trim()
                    ),
                    images,
                    2048,
                )
            }
            LocalAiFamily::Segmentation => {
                return Err(LocalAiError::EngineUnavailable {
                    family: request.family,
                    model: manifest.model.clone(),
                    message: "Qwen3-VL does not provide the segmentation pipeline.".to_string(),
                });
            }
        };
        let content = self
            .server
            .complete(pack_dir, manifest, &prompt, &images, max_tokens)
            .map_err(|message| LocalAiError::ExecutionFailed {
                family: request.family,
                retryable: true,
                message,
            })?;
        let artifact = match request.family {
            LocalAiFamily::Captioning => LocalAiArtifact::Text {
                role: TextRole::Caption,
                text: content.trim().to_string(),
            },
            LocalAiFamily::TextReplacement => {
                let raw = content.trim();
                serde_json::from_str::<serde_json::Value>(raw).map_err(|error| {
                    LocalAiError::ExecutionFailed {
                        family: request.family,
                        retryable: false,
                        message: format!(
                            "Qwen3-VL returned invalid text-reconstruction JSON: {error}"
                        ),
                    }
                })?;
                LocalAiArtifact::Json {
                    role: JsonRole::TextReconstruction,
                    mime_type: JsonMimeType::ApplicationJson,
                    text: raw.to_string(),
                }
            }
            LocalAiFamily::Segmentation => unreachable!(),
        };
        Ok(LocalAiExecuteResponse {
            model: manifest.model.clone(),
            artifacts: vec![artifact],
            warnings: Vec::new(),
        })
    }
}
