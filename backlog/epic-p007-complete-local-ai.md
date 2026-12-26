# Complete Local AI

- Canonical ID: `P7`
- Status: active; implementation complete, production validation pending
- Summary: make every AI task family and shipped AI workflow available through one installable, cross-platform local provider.

## Scope

- Replace the implementation-specific local image provider boundary with a composite `local-ai` provider.
- Support segmentation, inpainting, enhancement, generation, captioning, and structured text replacement locally.
- Use verified on-demand capability packs with license metadata, integrity receipts, repair, and uninstall behavior.
- Support Windows AMD/NVIDIA acceleration, Apple Silicon acceleration, and CPU fallback without Python.
- Preserve task-specific artifact contracts: pixel-aligned masks, images, text captions, and schema-validated reconstruction JSON.
- Complete reference-image, guide-context, enhancement-operation, cancellation, and output-sizing behavior in existing local image workflows.
- Add a user-facing captioning command instead of leaving the family dormant.

## Acceptance Criteria

- `local-ai` is selectable for every task family and every current AI command works offline after its packs are installed.
- Subject, background, prompt-object, and background-removal segmentation return exact-size masks.
- Text replacement creates reviewed editable text layers through the existing fail-closed schema parser.
- Generation, inpainting, guided edits, outpainting, and enhancement preserve all required inputs and expected dimensions.
- Runtime and model downloads use immutable manifests, expected sizes, SHA-256 verification, atomic activation, and retained license notices.
- Cancellation terminates native work and temporary job data is cleaned.
- Automated tests cover provider migration, pack integrity, all family contracts, workflow integration, and forced CPU fallback.

## Implementation Status

- The frontend now exposes one `local-ai` provider across all six task families, migrates the legacy provider ID, remembers provider-scoped model choices, and includes a user-facing Describe Image command.
- Stable Diffusion image workflows pass reference images, guides, operation context, bounded strength, and requested output dimensions to the native runtime; deterministic Lanczos3 upscaling supplies a truthful fallback where native upscale is unavailable.
- Capability packs use pinned artifact URLs, expected sizes, SHA-256 verification, atomic activation, receipts, provenance, dependency-aware installation, and settings UI for readiness and installation.
- Top navigation exposes AI Task Routing directly and an AI Providers submenu for OpenAI Compatible, Google Gemini, and Local AI; each destination opens only its own settings surface. Local model and capability-pack rows show task-family badges, and model installations report real byte progress through accessible progress bars.
- Qwen3-VL captioning and structured text reconstruction run through a managed loopback `llama-server` sidecar with health checks, response limits, timeouts, and process cleanup.
- Native segmentation now uses the shared Qwen3-VL llama sidecar for strict normalized subject/object localization and pinned SAM 2.1 Hiera Tiny ONNX encoder/decoder inference.
- Subject, object, background, and background-removal modes emit exact-input-size binary PNG masks; background masks are inverted after maximum-IoU mask selection.
- The curated SAM pack records onnx-community conversion provenance, Meta SAM 2.1 Apache-2.0 metadata, immutable artifact hashes/sizes, and its Qwen VLM pack dependency.
- ONNX Runtime has a CPU baseline on all builds and attempts CoreML on macOS with CPU fallback. DirectML is deferred because the generic `ort` downloaded Windows runtime does not safely provide the separately distributed DirectML runtime.
- Verification on 2026-07-20: production frontend build passes; all 15 native local-AI tests pass; all local-AI frontend suites pass except one unrelated relight prompt wording failure. The full Rust library suite has one unrelated capture-bounds assertion failure.

## Remaining Validation

- Install the approximately 1.5 GB Qwen/SAM packs and exercise captioning, structured reconstruction, semantic localization, exact-size segmentation, repair, and offline reuse with the pinned production artifacts.
- Exercise Windows AMD/NVIDIA, Apple Silicon, and forced CPU fallback on representative hardware; automated tests currently verify selection/contracts rather than full model inference on each backend.
- Add native cancellation that terminates in-flight `llama-server`, ONNX, and stable-diffusion work rather than only relying on request timeouts and cleanup guards.

## Related

- Shared requirements: `backlog/epic-r001-cross-cutting-product-requirements.md`
- Prior provider foundation: `backlog/done/epic-d006-ai-provider-foundations.md`
