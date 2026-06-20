# General Path and Bezier System

- Canonical IDs: `P6`
- Status: active priority
- Summary or outcome: establish a first-class cubic bezier path system so Vision Goblin can treat vector paths as a core editable document primitive, not a text-only special case. This unlocks reusable path layers, pen-driven path authoring and editing, text on path, shape/path conversions, and a stable foundation for clipping and AI-assisted path workflows.

## Scope

- Add a first-class `PathLayer` to the document model, serialization, history, and rendering stack.
- Define a general-purpose cubic bezier path model with subpaths, closed/open segments, and fill-rule support.
- Ship pen tool creation and direct path editing for anchors, handles, segment insertion, closure, and subpath selection.
- Integrate text on path into the shared path system instead of a text-only parallel feature.
- Support shape-to-path conversion and path-to-selection / selection-to-path style interoperability where practical for the initial slice.
- Keep the model extensible for future clipping masks, reusable vector operations, and AI-generated or AI-refined paths.

## Current status

- Phase 1 foundation is implemented in code: document-level `PathLayer`, pure path model helpers, pure cubic geometry helpers, canvas tracing/rendering, and document clone/serialize/deserialize/refresh integration.
- Pen/path editing slice is now implemented: selectable pen tool, anchor placement, drag-to-curve handle creation, open-path finalize/close flows, direct anchor/handle editing, canvas path overlays, and focused interaction tests.
- Path inspector slice is now implemented: selected path layers expose inspector controls for fill, fill rule, stroke, width, and line cap/join with immediate canvas refresh and focused inspector tests.
- Shape-to-path conversion is now implemented for shipped shape layers (`rectangle`, `ellipse`, `line`) with command/UI reachability and focused conversion tests.
- Text-on-path rendering/editing is now implemented for `PathLayer`: Canvas2D glyph placement follows shared path geometry, and the inspector exposes enable/content/font/color/alignment/offset/spacing controls with focused tests.
- Text-on-path polish is now implemented on top of the shared geometry helpers: inspector and rendering support explicit subpath selection, reverse direction, flipped baseline, perpendicular baseline offset, and trim start/end while keeping saved documents backward compatible.
- Shared vector-layer quality rendering is now improved for `PathLayer` and `ShapeLayer`: editor/document compositing can draw higher-resolution vector-backed sources at zoom so fills and strokes stay smooth without regressing tight path bounds.
- Compound path + selection interop slice is now implemented: `SubPath` supports add/subtract operations, shared path composition helpers drive fill rasterization, path→selection and selection→path are available through command wiring, and saved path documents remain backward compatible when old subpaths omit operation metadata.
- Clipping path slice is now implemented on top of shared composition rules: clip-capable layers own document-space `clippingPath`, path layers can be applied/released through commands, rendering clips source content before effects, and persistence/tests cover the new layer-owned mask semantics.
- Remaining slices: transform semantics for path geometry and richer path editing affordances.

## Acceptance Criteria

- Documents can create, save, reopen, duplicate, undo, and redo `PathLayer` content without rasterizing it.
- The path model supports cubic bezier segments, multiple subpaths, open and closed contours, and explicit fill rules.
- Users can create and edit paths with a pen-style workflow, including anchor placement, handle adjustment, segment continuation, and path closure.
- Text on path uses the shared path primitives rather than a separate bespoke geometry path.
- Existing shape content can convert into editable path content, and path geometry can drive selection conversion for downstream raster workflows.
- The architecture leaves a clean extension path for clipping and AI path features without reworking the core path model.

## Related

- Shared requirements: `backlog/epic-r001-cross-cutting-product-requirements.md`
- Text follow-up context: `backlog/epic-f460-text-capabilities-overhaul.md`
- Active index: `backlog/index-active.md`
