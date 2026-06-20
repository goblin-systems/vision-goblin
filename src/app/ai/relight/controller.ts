import type { DocumentState, RasterLayer } from "../../../editor/types";
import type { AiController } from "../controller";
import type { AiProviderId } from "../config";
import type { AiTask } from "../types";
import { artifactToCanvas, buildAiProvenance, buildInpaintingTask, getImageArtifact, replaceLayerWithCanvas, waitForJob } from "../editingSupport";
import { prepareMaskedRasterTarget } from "../maskedRasterTarget";
import { buildRelightPrompt, buildRelightRequestContext, serializeRelightRequestContext } from "./request";
import type { RelightSessionResult } from "./types";

export interface RelightWorkflowControllerDeps {
  aiController: AiController;
  renderEditorState: () => void;
  showToast: (message: string, variant?: "success" | "error" | "info") => void;
  log: (message: string, level?: "INFO" | "WARN" | "ERROR") => void;
  saveDebugImage: (dataUrl: string, jobName: string, direction: "input" | "output", label: string) => void;
  getPrimaryProviderIdForFamily?: (family: AiTask["family"]) => AiProviderId;
  getPreferredModelForFamily?: (family: AiTask["family"]) => string | undefined;
}

export interface RelightWorkflowController {
  apply(params: {
    doc: DocumentState;
    layer: RasterLayer;
    session: RelightSessionResult;
  }): Promise<void>;
}

export function createRelightWorkflowController(
  deps: RelightWorkflowControllerDeps,
): RelightWorkflowController {
  async function runTask(title: string, request: Parameters<AiController["queueTask"]>[0]) {
    deps.log(`AI task queued: "${title}" [${request.task.family}] id=${request.task.id}`);
    const job = deps.aiController.queueTask(request, title);
    const settled = await waitForJob(deps.aiController, job.id);
    const outcome = settled.taskResult;
    if (!outcome?.ok) {
      deps.log(`AI task failed: "${title}" – ${settled.message || "unknown error"}`, "ERROR");
      deps.showToast(settled.message || "AI task failed.", "error");
      return null;
    }
    deps.log(`AI task completed: "${title}"`);
    return outcome.response;
  }

  async function apply(params: { doc: DocumentState; layer: RasterLayer; session: RelightSessionResult }): Promise<void> {
    const primaryProviderId = deps.getPrimaryProviderIdForFamily?.("inpainting");
    if (primaryProviderId && primaryProviderId !== "gemini") {
      deps.log(`ai relight blocked: primary inpainting provider is ${primaryProviderId}, but relight requires Gemini.`, "WARN");
      deps.showToast("AI Relight currently requires Google Gemini as the primary inpainting provider.", "error");
      return;
    }

    const preparedTarget = prepareMaskedRasterTarget({
      doc: params.doc,
      layer: params.layer,
      inputScope: params.session.inputScope,
      surfaceMask: params.session.mask,
      emptyMaskPolicy: "fill-full-target",
      emptyMaskMessage: "Relight target is unavailable.",
    });
    if (!preparedTarget.ok) {
      deps.showToast(preparedTarget.error, "error");
      return;
    }

    const requestContext = buildRelightRequestContext({
      inputScope: params.session.inputScope,
      mask: preparedTarget.target.maskCanvas,
      lights: params.session.lights,
    });
    const serializedContext = serializeRelightRequestContext(requestContext);
    const prompt = buildRelightPrompt({
      prompt: params.session.prompt,
      lights: params.session.lights,
      useFullTargetFallback: preparedTarget.target.usedFullTargetFallback,
    });

    deps.log(`AI relight: lights=${params.session.lights.length}, inputScope=${params.session.inputScope}, scope=${preparedTarget.target.isLayerScope ? "layer" : "document"}, target=${preparedTarget.target.usedFullTargetFallback ? "full-target" : "masked"}, selection=${JSON.stringify(preparedTarget.target.selectionBounds)}`);
    deps.saveDebugImage(preparedTarget.target.scopedAsset.asset.data, "AI relight", "input", preparedTarget.target.scopedAsset.debugLabel);
    deps.saveDebugImage(preparedTarget.target.maskAsset.data, "AI relight", "input", preparedTarget.target.usedFullTargetFallback ? "mask-full-target" : "mask");

    const response = await runTask("AI relight", {
      task: buildInpaintingTask(
        preparedTarget.target.scopedAsset.asset,
        preparedTarget.target.maskAsset,
        prompt,
        "replace",
        {
          structuredContext: {
            mode: "relight",
            payload: serializedContext,
          },
        },
      ),
      metadata: {
        relightContext: serializedContext,
      },
      fallbackPolicy: "forbid",
      plannedProviderId: primaryProviderId,
      plannedModel: deps.getPreferredModelForFamily?.("inpainting"),
    });
    if (!response) {
      return;
    }
    deps.log(`AI task raw prompt: "${prompt}"`);
    deps.log(`AI task prompt metadata: image=${preparedTarget.target.outputExpectedWidth}×${preparedTarget.target.outputExpectedHeight}, mask=${preparedTarget.target.maskAsset.width ?? 0}×${preparedTarget.target.maskAsset.height ?? 0}, mode=replace, context=relight`);

    const artifact = getImageArtifact(response);
    if (!artifact) {
      deps.showToast("AI Relight returned no image.", "error");
      return;
    }
    deps.saveDebugImage(artifact.data, "AI relight", "output", "result");

    const resultCanvas = await artifactToCanvas(artifact, {
      expectedWidth: preparedTarget.target.outputExpectedWidth,
      expectedHeight: preparedTarget.target.outputExpectedHeight,
    });

    replaceLayerWithCanvas(
      params.doc,
      params.layer,
      preparedTarget.target.toLayerCanvas(resultCanvas),
      "AI Relight",
      buildAiProvenance(response, "relight", prompt, {
        relightContext: serializedContext,
      }),
    );
    deps.renderEditorState();
    deps.showToast("AI relight applied.", "success");
  }

  return {
    apply,
  };
}
