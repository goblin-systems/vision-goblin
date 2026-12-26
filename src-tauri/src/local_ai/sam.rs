use super::catalog::QWEN_PACK_ID;
use super::dto::{
    LocalAiArtifact, LocalAiError, LocalAiExecuteRequest, LocalAiExecuteResponse, LocalAiFamily,
};
use super::engine::{LocalAiEngine, QwenVlEngine};
use super::installer::read_verified_manifest;
use super::manifest::CapabilityPackManifest;
use base64::Engine as _;
use image::{DynamicImage, GrayImage, ImageEncoder, Luma};
use ort::session::Session;
use ort::value::Tensor;
use serde::Deserialize;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::Arc;

const MODEL_SIZE: usize = 1024;
const ENCODER_FILE: &str = "vision_encoder.onnx";
const DECODER_FILE: &str = "prompt_encoder_mask_decoder.onnx";

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct NormalizedBox([f32; 4]);

impl NormalizedBox {
    pub fn new(x1: f32, y1: f32, x2: f32, y2: f32) -> Result<Self, String> {
        let values = [x1, y1, x2, y2];
        if !values
            .iter()
            .all(|value| value.is_finite() && (0.0..=1.0).contains(value))
            || x1 >= x2
            || y1 >= y2
        {
            return Err(
                "Localization box must be finite, normalized to 0..1, and non-empty.".to_string(),
            );
        }
        Ok(Self(values))
    }

    pub fn model_coordinates(self) -> [f32; 4] {
        self.0.map(|coordinate| coordinate * MODEL_SIZE as f32)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BoxResponse {
    #[serde(rename = "box")]
    box_: [f32; 4],
}

pub fn parse_normalized_box(value: &str) -> Result<NormalizedBox, String> {
    let parsed: BoxResponse = serde_json::from_str(value)
        .map_err(|error| format!("Qwen3-VL returned invalid localization JSON: {error}"))?;
    NormalizedBox::new(
        parsed.box_[0],
        parsed.box_[1],
        parsed.box_[2],
        parsed.box_[3],
    )
}

pub struct SamSegmentationEngine {
    packs_dir: PathBuf,
    qwen: Arc<QwenVlEngine>,
}

impl SamSegmentationEngine {
    pub fn new(packs_dir: PathBuf, qwen: Arc<QwenVlEngine>) -> Self {
        Self { packs_dir, qwen }
    }
}

impl LocalAiEngine for SamSegmentationEngine {
    fn execute(
        &self,
        request: &LocalAiExecuteRequest,
        manifest: &CapabilityPackManifest,
        pack_dir: &Path,
    ) -> Result<LocalAiExecuteResponse, LocalAiError> {
        let image_url = request
            .input_image
            .as_deref()
            .filter(|value| value.starts_with("data:image/"))
            .ok_or_else(|| LocalAiError::InvalidRequest {
                message: "Segmentation requires inputImage as an image data URL.".to_string(),
            })?;
        let (qwen_dir, qwen_manifest) =
            find_qwen_pack(&self.packs_dir).ok_or_else(|| LocalAiError::MissingCapabilityPack {
                family: LocalAiFamily::Segmentation,
                required_pack_ids: vec![QWEN_PACK_ID.to_string()],
                message: "The SAM segmentation pack requires the Qwen VLM capability pack."
                    .to_string(),
            })?;
        let mode = request.mode.as_deref().unwrap_or("subject");
        let (target, invert) = match mode {
            "subject" | "background-removal" => ("the primary foreground subject", false),
            "background" => ("the primary foreground subject", true),
            "object" => {
                let prompt = request.prompt.trim();
                if prompt.is_empty() {
                    return Err(LocalAiError::InvalidRequest {
                        message: "Object segmentation requires a non-empty prompt.".to_string(),
                    });
                }
                (prompt, false)
            }
            value => {
                return Err(LocalAiError::InvalidRequest {
                    message: format!("Unsupported segmentation mode '{value}'."),
                })
            }
        };
        let prompt_box = self
            .qwen
            .localize(&qwen_dir, &qwen_manifest, image_url, target)
            .map_err(|message| LocalAiError::ExecutionFailed {
                family: LocalAiFamily::Segmentation,
                retryable: true,
                message,
            })?;
        let image = decode_data_url(image_url).map_err(invalid_request)?;
        let width = image.width();
        let height = image.height();
        if request.width.is_some_and(|value| value != width)
            || request.height.is_some_and(|value| value != height)
        {
            return Err(invalid_request(
                "Segmentation request dimensions do not match inputImage.".to_string(),
            ));
        }
        let mask =
            run_sam(pack_dir, image, prompt_box, width, height, invert).map_err(|message| {
                LocalAiError::ExecutionFailed {
                    family: LocalAiFamily::Segmentation,
                    retryable: true,
                    message,
                }
            })?;
        Ok(LocalAiExecuteResponse {
            model: manifest.model.clone(),
            artifacts: vec![LocalAiArtifact::Mask {
                mime_type: "image/png".to_string(),
                data: format!(
                    "data:image/png;base64,{}",
                    base64::engine::general_purpose::STANDARD.encode(mask)
                ),
                width,
                height,
                label: Some(mode.to_string()),
            }],
            warnings: Vec::new(),
        })
    }
}

fn invalid_request(message: String) -> LocalAiError {
    LocalAiError::InvalidRequest { message }
}

fn find_qwen_pack(packs_dir: &Path) -> Option<(PathBuf, CapabilityPackManifest)> {
    let versions = std::fs::read_dir(packs_dir.join(QWEN_PACK_ID)).ok()?;
    let mut candidates = versions
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            read_verified_manifest(&path)
                .ok()
                .map(|manifest| (path, manifest))
        })
        .collect::<Vec<_>>();
    candidates.sort_by(|left, right| left.1.version.cmp(&right.1.version));
    candidates.into_iter().next()
}

fn decode_data_url(value: &str) -> Result<DynamicImage, String> {
    let (metadata, payload) = value
        .split_once(',')
        .ok_or("Image data URL is missing its payload.")?;
    if !metadata.ends_with(";base64") {
        return Err("Image data URL must use base64 encoding.".to_string());
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(payload)
        .map_err(|error| format!("Image data URL has invalid base64: {error}"))?;
    image::load_from_memory(&bytes)
        .map_err(|error| format!("Could not decode input image: {error}"))
}

fn run_sam(
    pack_dir: &Path,
    image: DynamicImage,
    prompt_box: NormalizedBox,
    width: u32,
    height: u32,
    invert: bool,
) -> Result<Vec<u8>, String> {
    let mut encoder = session(&pack_dir.join(ENCODER_FILE))?;
    let mut decoder = session(&pack_dir.join(DECODER_FILE))?;
    let pixels = preprocess(image);
    let encoder_outputs = encoder
        .run(ort::inputs![
            "pixel_values" => Tensor::from_array(([1usize, 3, MODEL_SIZE, MODEL_SIZE], pixels))
                .map_err(|error| error.to_string())?
        ])
        .map_err(|error| format!("SAM vision encoder failed: {error}"))?;
    let embedding0 = owned_tensor(&encoder_outputs["image_embeddings.0"])?;
    let embedding1 = owned_tensor(&encoder_outputs["image_embeddings.1"])?;
    let embedding2 = owned_tensor(&encoder_outputs["image_embeddings.2"])?;
    drop(encoder_outputs);

    let decoder_outputs = decoder
        .run(ort::inputs![
            "input_points" => Tensor::from_array(([1usize, 1, 0, 2], Vec::<f32>::new())).map_err(|error| error.to_string())?,
            "input_labels" => Tensor::from_array(([1usize, 1, 0], Vec::<i64>::new())).map_err(|error| error.to_string())?,
            "input_boxes" => Tensor::from_array(([1usize, 1, 4], prompt_box.model_coordinates().to_vec())).map_err(|error| error.to_string())?,
            "image_embeddings.0" => embedding0,
            "image_embeddings.1" => embedding1,
            "image_embeddings.2" => embedding2,
        ])
        .map_err(|error| format!("SAM prompt decoder failed: {error}"))?;
    let (_, scores) = decoder_outputs["iou_scores"]
        .try_extract_tensor::<f32>()
        .map_err(|error| format!("SAM IoU output is invalid: {error}"))?;
    let best = scores
        .iter()
        .enumerate()
        .max_by(|left, right| left.1.total_cmp(right.1))
        .map(|(index, _)| index)
        .ok_or("SAM returned no IoU scores.")?;
    let (shape, masks) = decoder_outputs["pred_masks"]
        .try_extract_tensor::<f32>()
        .map_err(|error| format!("SAM mask output is invalid: {error}"))?;
    if shape.len() != 5 || shape[2] as usize != scores.len() {
        return Err(format!("SAM returned unexpected mask shape {shape:?}."));
    }
    let mask_height = shape[3] as usize;
    let mask_width = shape[4] as usize;
    let plane = mask_width * mask_height;
    let start = best * plane;
    let resized = resize_logits(
        &masks[start..start + plane],
        mask_width,
        mask_height,
        width,
        height,
    );
    encode_binary_mask(&resized, width, height, invert)
}

fn session(path: &Path) -> Result<Session, String> {
    let mut builder = Session::builder().map_err(|error| error.to_string())?;
    #[cfg(target_os = "macos")]
    let builder = builder
        .with_execution_providers([
            ort::execution_providers::CoreMLExecutionProvider::default().build()
        ])
        .map_err(|error| format!("Could not configure CoreML with CPU fallback: {error}"))?;
    builder
        .commit_from_file(path)
        .map_err(|error| format!("Could not load ONNX model {}: {error}", path.display()))
}

fn owned_tensor(value: &ort::value::DynValue) -> Result<Tensor<f32>, String> {
    let (shape, values) = value
        .try_extract_tensor::<f32>()
        .map_err(|error| format!("SAM encoder output is invalid: {error}"))?;
    Tensor::from_array((
        shape
            .iter()
            .map(|dimension| *dimension as usize)
            .collect::<Vec<_>>(),
        values.to_vec(),
    ))
    .map_err(|error| error.to_string())
}

fn preprocess(image: DynamicImage) -> Vec<f32> {
    let resized = image
        .resize_exact(
            MODEL_SIZE as u32,
            MODEL_SIZE as u32,
            image::imageops::FilterType::Triangle,
        )
        .to_rgb8();
    let mut output = vec![0.0; 3 * MODEL_SIZE * MODEL_SIZE];
    let mean = [0.485, 0.456, 0.406];
    let std = [0.229, 0.224, 0.225];
    for (index, pixel) in resized.pixels().enumerate() {
        for channel in 0..3 {
            output[channel * MODEL_SIZE * MODEL_SIZE + index] =
                (pixel[channel] as f32 / 255.0 - mean[channel]) / std[channel];
        }
    }
    output
}

fn resize_logits(
    source: &[f32],
    source_width: usize,
    source_height: usize,
    width: u32,
    height: u32,
) -> Vec<f32> {
    let mut output = vec![0.0; width as usize * height as usize];
    for y in 0..height as usize {
        let source_y = ((y as f32 + 0.5) * source_height as f32 / height as f32 - 0.5)
            .clamp(0.0, (source_height - 1) as f32);
        let y0 = source_y.floor() as usize;
        let y1 = (y0 + 1).min(source_height - 1);
        let fy = source_y - y0 as f32;
        for x in 0..width as usize {
            let source_x = ((x as f32 + 0.5) * source_width as f32 / width as f32 - 0.5)
                .clamp(0.0, (source_width - 1) as f32);
            let x0 = source_x.floor() as usize;
            let x1 = (x0 + 1).min(source_width - 1);
            let fx = source_x - x0 as f32;
            let top =
                source[y0 * source_width + x0] * (1.0 - fx) + source[y0 * source_width + x1] * fx;
            let bottom =
                source[y1 * source_width + x0] * (1.0 - fx) + source[y1 * source_width + x1] * fx;
            output[y * width as usize + x] = top * (1.0 - fy) + bottom * fy;
        }
    }
    output
}

pub fn encode_binary_mask(
    logits: &[f32],
    width: u32,
    height: u32,
    invert: bool,
) -> Result<Vec<u8>, String> {
    if logits.len() != width as usize * height as usize {
        return Err("Mask data length does not match its dimensions.".to_string());
    }
    let image = GrayImage::from_fn(width, height, |x, y| {
        let selected = logits[y as usize * width as usize + x as usize] > 0.0;
        Luma([if selected ^ invert { 255 } else { 0 }])
    });
    let mut png = Cursor::new(Vec::new());
    image::codecs::png::PngEncoder::new(&mut png)
        .write_image(image.as_raw(), width, height, image::ExtendedColorType::L8)
        .map_err(|error| format!("Could not encode segmentation mask: {error}"))?;
    Ok(png.into_inner())
}
