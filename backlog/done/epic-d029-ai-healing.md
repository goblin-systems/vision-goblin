# AI Healing

- Canonical IDs: `D29`
- Legacy IDs: `P005`
- Status: shipped
- Summary or outcome: single-pass AI healing is shipped as a standard AI action using the unified AI mask session, shared masked raster target prep, and a fixed healing prompt, without replacing the manual healing brush.

## Shipped scope

- Added `AI: Healing` command registration and AI navigation entry so the tool is reachable like other AI actions.
- Reused the shared single-channel AI mask session with selection-capable tools and the standard input-scope control.
- Requires a non-empty user mask for healing; blank masks fail closed instead of silently healing the full target.
- Reused shared masked raster target preparation so healing and replace-raster-text share document-scope vs selected-layer coordinate handling.
- Runs one `inpainting` task with the fixed healing prompt and applies the result back as an undoable AI raster edit with provenance.
- Preserved `replaceRasterText` blank-mask full-target fallback behaviour.
- Kept the manual healing brush as a separate editor-domain tool.
- Landed targeted coverage across mask-session behavior, controller behavior, shared raster-target prep, prompt contract, command registration, and nav wiring.

## Acceptance Criteria

- User can invoke AI Healing from app command surfaces.
- AI Healing opens the shared single-channel AI mask workflow.
- Empty masks are rejected for AI Healing.
- Healing performs one inpainting request using the fixed healing prompt.
- `replaceRasterText` still supports blank-mask full-target fallback.
- Manual healing brush remains available as a separate tool.
- Targeted tests cover controller behavior, shared raster-target prep, command registration, and nav wiring.

## Related

- Unified mask session baseline: `backlog/done/epic-d028-unified-ai-mask-session.md`
- Raster text cleanup follow-up: `backlog/epic-f420-ai-text-cleanup-and-ocr-replace.md`
- Shared requirements: `backlog/epic-r001-cross-cutting-product-requirements.md`
- Done index: `backlog/index-done.md`
