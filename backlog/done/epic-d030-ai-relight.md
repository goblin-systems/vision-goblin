# AI Relight

- Canonical IDs: `D30`
- Legacy IDs: `F4.3`
- Status: shipped
- Summary or outcome: specialized AI relighting is shipped as a guided workflow that combines optional mask targeting, visible on-canvas mask and light controls, structured relight request context, and direct apply editing so users can change perceived lighting without a full scene rewrite.

## Shipped scope

- Added `AI: Relight` command and AI navigation wiring so the workflow is reachable from standard app command surfaces.
- Shipped a specialized relight session rather than a generic prompt-only AI flow.
- Lets the user define the target region with the existing AI mask-session foundation and place one or more on-canvas light controls for the active session.
- Keeps the painted relight mask visible through the shared canvas mask overlay render path during the active session.
- Each light supports color and intensity controls, with direction available as an optional control rather than a mandatory setup step.
- Sends relight requests with structured light-source context alongside the target mask so the model receives more than mask-only instructions.
- Allows blank-mask full-target fallback when the user wants to relight the whole target instead of a painted subset.
- Applies relight directly after the guided session and commits through the normal undo and provenance model.
- Commits any active transform draft before relight starts so stale transform previews cannot hide the newly applied relight result on canvas.
- Follow-up provider routing polish shipped: relight now uses the configured inpainting provider instead of requiring Gemini-specific routing.
- Keeps the shipped scope focused on portrait, product, and simple-scene relighting rather than full 3D lighting simulation, scene reconstruction, or broader scene replacement.
- Manager review confirmed command wiring, relight session behavior, visible mask overlays, on-canvas controls, structured request context, direct-apply flow, transform-preview safety, targeted regression coverage, and passing production build.

## Acceptance Criteria

- A user can trigger relight, optionally define a target mask, place at least one on-canvas light source, and apply the result directly.
- If the relight mask is left blank, the workflow falls back to relighting the full prepared target instead of failing.
- Each light source supports color and intensity controls, and direction can be added when needed without being mandatory for every light.
- The relight request is framed from both the selected or masked image region and the configured light-source information rather than from a mask alone.
- The output changes lighting in a visible way without reading as a broad style-transfer or scene-rewrite feature.
- Applying the result creates a normal undoable edit with provenance.
- Applying the result remains visibly correct even when a transform draft had been active before relight was launched.
- Common portrait and product cases preserve subject structure and remain credible at normal viewing size.
- The UI makes it clear when an image is a weak fit, such as busy multi-light scenes, extreme reflections, or severe backlighting that the model cannot reliably reconstruct.
- Targeted relight regression tests pass and `npm run build` passes for the released integration.

## Related

- Foundation dependency: `backlog/done/epic-d006-ai-provider-foundations.md`
- Mask-session foundation: `backlog/done/epic-d028-unified-ai-mask-session.md`
- Enhancement baseline: `backlog/done/epic-d009-ai-enhancement-and-style.md`
- Related lighting workflow baseline: `backlog/done/epic-d022-ai-add-shadow.md`
- Shared requirements: `backlog/epic-r001-cross-cutting-product-requirements.md`
- Done index: `backlog/index-done.md`
