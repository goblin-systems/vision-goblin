import { applyIcons } from "@goblin-systems/goblin-design-system";
import { createMaskCanvas, type SelectionMode } from "../../../editor/selection";
import type { DocumentState } from "../../../editor/types";
import type { ToolName } from "../../../settings";
import {
  DEFAULT_AI_INPUT_SCOPE,
  renderAiInputScopeOptions,
  resolveAiInputScope,
} from "../inputScope";
import { getSelectionModeActionLabel, renderSelectionModeButtonInner } from "../../selectionModeButtons";
import type { AiInputScope } from "../types";
import type {
  RelightCanvasOverlayState,
  RelightDirectionVector,
  RelightLight,
  RelightLightHandle,
  RelightSessionResult,
} from "./types";

const DEFAULT_ALLOWED_TOOLS: ToolName[] = ["brush", "eraser", "marquee", "lasso", "polygon-lasso", "magic-wand"];
const SELECTION_TOOLS: ToolName[] = ["marquee", "lasso", "polygon-lasso", "magic-wand"];
const SELECTION_MODES: SelectionMode[] = ["replace", "add", "subtract", "intersect"];
const TOOL_ICON_MAP: Partial<Record<ToolName, string>> = {
  brush: "paintbrush",
  eraser: "eraser",
  marquee: "square-dashed",
  lasso: "lasso",
  "polygon-lasso": "pentagon",
  "magic-wand": "wand-sparkles",
};

export interface RelightSessionControllerDeps {
  mountRoot: HTMLElement;
  getActiveTool: () => ToolName;
  setActiveTool: (tool: ToolName) => void;
  setSelectionMode: (mode: SelectionMode) => void;
  getSelectionMode: () => SelectionMode;
  renderCanvas: () => void;
  renderEditorState: () => void;
  showToast: (message: string, variant?: "success" | "error" | "info") => void;
}

export interface RelightPaintTarget {
  canvas: HTMLCanvasElement;
  historyMode: "ephemeral";
  paintLabel: string;
  logLabel: string;
}

export interface RelightMaskOverlay {
  canvas: HTMLCanvasElement;
  color: string;
  outlineColor: string;
  active: boolean;
}

export interface RelightSessionController {
  start(doc: DocumentState): Promise<RelightSessionResult | null>;
  cancel(): void;
  complete(): RelightSessionResult | null;
  isActive(): boolean;
  getMaskPaintTarget(): RelightPaintTarget | null;
  getMaskCanvas(): HTMLCanvasElement | null;
  getMaskOverlays(): RelightMaskOverlay[];
  getOverlayState(): RelightCanvasOverlayState | null;
  syncToolState(): void;
  hitTestLight(docX: number, docY: number, scale: number): { lightId: string; handle: RelightLightHandle } | null;
  beginLightDrag(lightId: string, handle: RelightLightHandle): boolean;
  updateLightDrag(docX: number, docY: number): boolean;
  endLightDrag(): void;
  getDragCursor(docX: number, docY: number, scale: number): string | null;
}

interface RelightSessionState {
  doc: DocumentState;
  panel: HTMLElement;
  resolve: ((value: RelightSessionResult | null) => void) | null;
  previousTool: ToolName | null;
  inputScope: AiInputScope;
  prompt: string;
  mask: HTMLCanvasElement;
  lights: RelightLight[];
  selectedLightId: string | null;
  dragging: { lightId: string; handle: RelightLightHandle } | null;
}

export const RELIGHT_PRIMARY_PROVIDER_ID = "gemini" as const;

const DEFAULT_PROMPT = "Relight the scene with believable highlights and shadows.";
const DEFAULT_LIGHT_COLOR = "#fff0c2";
const DEFAULT_LIGHT_INTENSITY = 70;
const LIGHT_HIT_RADIUS = 14;
const DIRECTION_HANDLE_DISTANCE = 42;
const DIRECTION_HANDLE_HIT_RADIUS = 10;
const RELIGHT_MASK_COLOR = "rgba(116, 178, 255, 0.34)";
const RELIGHT_MASK_OUTLINE = "rgba(255, 255, 255, 0.92)";

function hasSelectionTools(tools: ToolName[]): boolean {
  return tools.some((tool) => SELECTION_TOOLS.includes(tool));
}

function createLight(doc: DocumentState): RelightLight {
  return {
    id: `relight-light-${crypto.randomUUID()}`,
    x: Math.round(doc.width * 0.7),
    y: Math.round(doc.height * 0.25),
    color: DEFAULT_LIGHT_COLOR,
    intensity: DEFAULT_LIGHT_INTENSITY,
    direction: { x: -0.6, y: 0.8 },
  };
}

function normalizeDirection(vector: RelightDirectionVector | null): RelightDirectionVector | null {
  if (!vector) {
    return null;
  }
  const length = Math.hypot(vector.x, vector.y);
  if (length < 0.0001) {
    return null;
  }
  return { x: vector.x / length, y: vector.y / length };
}

function directionHandlePoint(light: RelightLight): { x: number; y: number } | null {
  const direction = normalizeDirection(light.direction);
  if (!direction) {
    return null;
  }
  return {
    x: light.x + direction.x * DIRECTION_HANDLE_DISTANCE,
    y: light.y + direction.y * DIRECTION_HANDLE_DISTANCE,
  };
}

export function createRelightSessionController(
  deps: RelightSessionControllerDeps,
): RelightSessionController {
  let session: RelightSessionState | null = null;

  function updateToolButtons() {
    if (!session) {
      return;
    }
    const activeTool = deps.getActiveTool();
    session.panel.querySelectorAll<HTMLButtonElement>("[data-relight-tool]").forEach((button) => {
      button.classList.toggle("is-active", button.getAttribute("data-relight-tool") === activeTool);
    });
  }

  function updateSelectionModeButtons(nextMode?: SelectionMode) {
    if (!session) {
      return;
    }
    const mode = nextMode ?? deps.getSelectionMode();
    session.panel.querySelectorAll<HTMLButtonElement>("[data-relight-selection-mode]").forEach((button) => {
      button.classList.toggle("is-active", button.getAttribute("data-relight-selection-mode") === mode);
    });
  }

  function renderSelectedLightControls() {
    const activeSession = session;
    if (!activeSession) {
      return;
    }
    const light = activeSession.lights.find((entry) => entry.id === activeSession.selectedLightId) ?? activeSession.lights[0] ?? null;
    const empty = activeSession.panel.querySelector<HTMLElement>("[data-relight-no-light]");
    const controls = activeSession.panel.querySelector<HTMLElement>("[data-relight-light-controls]");
    const title = activeSession.panel.querySelector<HTMLElement>("[data-relight-selected-light-title]");
    const colorInput = activeSession.panel.querySelector<HTMLInputElement>("[data-relight-light-color]");
    const intensityInput = activeSession.panel.querySelector<HTMLInputElement>("[data-relight-light-intensity]");
    const intensityOutput = activeSession.panel.querySelector<HTMLOutputElement>("[data-relight-light-intensity-output]");
    const directionToggle = activeSession.panel.querySelector<HTMLInputElement>("[data-relight-direction-enabled]");

    if (!controls || !empty || !title || !colorInput || !intensityInput || !intensityOutput || !directionToggle) {
      return;
    }

    if (!light) {
      empty.hidden = false;
      controls.hidden = true;
      return;
    }

    activeSession.selectedLightId = light.id;
    empty.hidden = true;
    controls.hidden = false;
    title.textContent = `Light ${activeSession.lights.findIndex((entry) => entry.id === light.id) + 1}`;
    colorInput.value = light.color;
    intensityInput.value = String(Math.round(light.intensity));
    intensityOutput.textContent = String(Math.round(light.intensity));
    directionToggle.checked = !!normalizeDirection(light.direction);
  }

  function getSelectedLight(): RelightLight | null {
    const activeSession = session;
    if (!activeSession) {
      return null;
    }
    return activeSession.lights.find((light) => light.id === activeSession.selectedLightId) ?? activeSession.lights[0] ?? null;
  }

  function selectLight(lightId: string | null) {
    if (!session) {
      return;
    }
    session.selectedLightId = lightId;
    renderSelectedLightControls();
    deps.renderCanvas();
  }

  function addLight() {
    if (!session) {
      return;
    }
    const light = createLight(session.doc);
    session.lights.push(light);
    session.selectedLightId = light.id;
    renderSelectedLightControls();
    deps.renderCanvas();
  }

  function removeSelectedLight() {
    if (!session || session.lights.length <= 1) {
      return;
    }
    const selectedId = session.selectedLightId;
    session.lights = session.lights.filter((light) => light.id !== selectedId);
    session.selectedLightId = session.lights[0]?.id ?? null;
    renderSelectedLightControls();
    deps.renderCanvas();
  }

  function close(result: RelightSessionResult | null, toast?: string) {
    const active = session;
    if (!active) {
      return result;
    }
    session = null;
    active.panel.remove();
    deps.mountRoot.hidden = true;
    if (active.previousTool) {
      deps.setActiveTool(active.previousTool);
    }
    deps.renderCanvas();
    if (toast) {
      deps.showToast(toast, result ? "success" : "info");
    }
    active.resolve?.(result);
    return result;
  }

  function bindPanel(panel: HTMLElement) {
    panel.querySelectorAll<HTMLButtonElement>("[data-relight-tool]").forEach((button) => {
      button.addEventListener("click", () => {
        const tool = button.getAttribute("data-relight-tool") as ToolName | null;
        if (!tool) {
          return;
        }
        deps.setActiveTool(tool);
        updateToolButtons();
      });
    });

    panel.querySelectorAll<HTMLButtonElement>("[data-relight-selection-mode]").forEach((button) => {
      button.addEventListener("click", () => {
        const mode = button.getAttribute("data-relight-selection-mode") as SelectionMode | null;
        if (!mode) {
          return;
        }
        deps.setSelectionMode(mode);
        updateSelectionModeButtons(mode);
      });
    });

    panel.querySelectorAll<HTMLElement>("[data-relight-cancel]").forEach((button) => {
      button.addEventListener("click", () => cancel());
    });
    panel.querySelector<HTMLElement>("[data-relight-complete]")?.addEventListener("click", () => {
      complete();
    });

    panel.querySelector<HTMLElement>("[data-relight-add-light]")?.addEventListener("click", () => addLight());
    panel.querySelector<HTMLElement>("[data-relight-remove-light]")?.addEventListener("click", () => removeSelectedLight());

    const promptInput = panel.querySelector<HTMLTextAreaElement>("[data-relight-prompt]");
    promptInput?.addEventListener("input", () => {
      if (!session) {
        return;
      }
      session.prompt = promptInput.value;
    });

    const scopeSelect = panel.querySelector<HTMLSelectElement>("[data-relight-input-scope]");
    scopeSelect?.addEventListener("change", () => {
      if (!session) {
        return;
      }
      session.inputScope = resolveAiInputScope(scopeSelect.value);
    });

    const colorInput = panel.querySelector<HTMLInputElement>("[data-relight-light-color]");
    colorInput?.addEventListener("input", () => {
      const light = getSelectedLight();
      if (!light) {
        return;
      }
      light.color = colorInput.value;
      deps.renderCanvas();
    });

    const intensityInput = panel.querySelector<HTMLInputElement>("[data-relight-light-intensity]");
    const intensityOutput = panel.querySelector<HTMLOutputElement>("[data-relight-light-intensity-output]");
    intensityInput?.addEventListener("input", () => {
      const light = getSelectedLight();
      if (!light || !intensityOutput) {
        return;
      }
      light.intensity = Number(intensityInput.value || light.intensity);
      intensityOutput.textContent = String(Math.round(light.intensity));
      deps.renderCanvas();
    });

    const directionToggle = panel.querySelector<HTMLInputElement>("[data-relight-direction-enabled]");
    directionToggle?.addEventListener("change", () => {
      const light = getSelectedLight();
      if (!light) {
        return;
      }
      light.direction = directionToggle.checked ? normalizeDirection(light.direction) ?? { x: -0.6, y: 0.8 } : null;
      deps.renderCanvas();
    });
  }

  function createPanel(): HTMLElement {
    const showSelectionMode = hasSelectionTools(DEFAULT_ALLOWED_TOOLS);
    const toolPickerHtml = `
      <div class="ai-mask-panel__tools" data-relight-tools>
        <span>Mask tools</span>
        <div class="ai-mask-panel__tool-buttons">
          ${DEFAULT_ALLOWED_TOOLS.map((tool) => `
            <button type="button" class="icon-btn" data-relight-tool="${tool}" aria-label="${tool}" title="${tool}">
              <i data-lucide="${TOOL_ICON_MAP[tool] ?? "circle"}"></i>
            </button>
          `).join("")}
        </div>
      </div>`;
    const selectionModeHtml = showSelectionMode
      ? `<div class="ai-mask-panel__mode" data-relight-modes>
          <span>Selection mode</span>
          <div class="ai-mask-panel__mode-buttons">
            ${SELECTION_MODES.map((mode) => {
              const label = getSelectionModeActionLabel(mode);
              const content = renderSelectionModeButtonInner(mode);
              return `<button type="button" class="secondary-btn slim-btn selection-mode-btn selection-mode-btn--compact" data-relight-selection-mode="${mode}" aria-label="${label}" title="${label}">${content}</button>`;
            }).join("")}
          </div>
        </div>`
      : "";

    const panel = document.createElement("section");
    panel.className = "ai-mask-panel ai-relight-panel";
    panel.setAttribute("data-relight-session", "");
    panel.innerHTML = `
      <div class="modal-card ai-mask-panel__card ai-relight-panel__card">
        <div class="modal-header">
          <h3>AI: Relight</h3>
          <button class="icon-btn modal-close-btn" type="button" data-relight-cancel aria-label="Close">
            <i data-lucide="x"></i>
          </button>
        </div>
        <p class="modal-body-text">Paint an optional target mask, place one or more on-canvas light sources, then apply the relight directly.</p>
        <div class="modal-body ai-mask-panel__body ai-relight-panel__body">
          ${toolPickerHtml}
          ${selectionModeHtml}
          <label class="field-block">
            <span>Relight prompt</span>
            <textarea class="input ai-relight-panel__prompt" data-relight-prompt rows="3">${DEFAULT_PROMPT}</textarea>
          </label>
          <label class="field-block">
            <span>Input scope</span>
            <select class="input" data-relight-input-scope>${renderAiInputScopeOptions(DEFAULT_AI_INPUT_SCOPE)}</select>
          </label>
          <div class="field-block ai-relight-panel__lights-block">
            <div class="ai-relight-panel__lights-header">
              <span>Lights</span>
              <div class="ai-relight-panel__light-actions">
                <button type="button" class="secondary-btn slim-btn" data-relight-add-light>Add light</button>
                <button type="button" class="secondary-btn slim-btn" data-relight-remove-light>Remove light</button>
              </div>
            </div>
            <p class="ai-relight-panel__hint">Mask painting is optional. Leave it blank to relight the full target. Drag the circular handle to move a light. Drag the smaller handle to change direction when enabled.</p>
          </div>
          <div data-relight-no-light hidden>No light selected.</div>
          <div data-relight-light-controls>
            <div class="field-block">
              <span data-relight-selected-light-title>Light 1</span>
            </div>
            <div class="inline-control-grid ai-relight-panel__light-grid">
              <label class="field-block">
                <span>Colour</span>
                <input type="color" data-relight-light-color value="${DEFAULT_LIGHT_COLOR}" />
              </label>
              <label class="field-block">
                <span>Intensity</span>
                <div class="range-with-value">
                  <input type="range" min="0" max="100" step="1" value="${DEFAULT_LIGHT_INTENSITY}" data-relight-light-intensity />
                  <output data-relight-light-intensity-output>${DEFAULT_LIGHT_INTENSITY}</output>
                </div>
              </label>
            </div>
            <label class="checkbox-label">
              <input type="checkbox" data-relight-direction-enabled checked />
              <span>Enable direction handle</span>
            </label>
          </div>
          <p class="ai-mask-panel__hint">Weak-fit scenes: busy mixed lighting, heavy reflections, or extreme backlight may need manual finishing.</p>
        </div>
        <div class="modal-footer ai-mask-panel__actions">
          <button type="button" class="secondary-btn" data-relight-cancel>Cancel</button>
          <button type="button" data-relight-complete>Apply Relight</button>
        </div>
      </div>
    `;
    deps.mountRoot.hidden = false;
    deps.mountRoot.replaceChildren(panel);
    applyIcons();
    return panel;
  }

  function start(doc: DocumentState): Promise<RelightSessionResult | null> {
    if (session) {
      close(null);
    }
    const panel = createPanel();
    bindPanel(panel);
    const mask = createMaskCanvas(doc.width, doc.height);
    const lights = [createLight(doc)];
    const previousTool = deps.getActiveTool();
    const needsToolSwitch = !DEFAULT_ALLOWED_TOOLS.includes(previousTool);
    if (needsToolSwitch) {
      deps.setActiveTool(DEFAULT_ALLOWED_TOOLS[0]);
    }

    const promise = new Promise<RelightSessionResult | null>((resolve) => {
      session = {
        doc,
        panel,
        resolve,
        previousTool: needsToolSwitch ? previousTool : null,
        inputScope: DEFAULT_AI_INPUT_SCOPE,
        prompt: DEFAULT_PROMPT,
        mask,
        lights,
        selectedLightId: lights[0]?.id ?? null,
        dragging: null,
      };
    });

    renderSelectedLightControls();
    updateToolButtons();
    updateSelectionModeButtons();
    deps.renderCanvas();
    deps.showToast("Paint an optional relight target, then place and adjust at least one light.", "info");
    return promise;
  }

  function cancel() {
    close(null, "AI relight cancelled.");
  }

  function complete(): RelightSessionResult | null {
    if (!session) {
      return null;
    }
    if (session.lights.length === 0) {
      deps.showToast("Add at least one light before applying relight.", "error");
      return null;
    }
    return close({
      inputScope: session.inputScope,
      prompt: session.prompt.trim() || DEFAULT_PROMPT,
      mask: session.mask,
      lights: session.lights.map((light) => ({
        ...light,
        direction: normalizeDirection(light.direction),
      })),
    });
  }

  function isActive(): boolean {
    return !!session;
  }

  function getMaskPaintTarget(): RelightPaintTarget | null {
    if (!session) {
      return null;
    }
    return {
      canvas: session.mask,
      historyMode: "ephemeral",
      paintLabel: "Painted AI relight mask",
      logLabel: "AI relight mask",
    };
  }

  function getMaskCanvas(): HTMLCanvasElement | null {
    return session?.mask ?? null;
  }

  function getMaskOverlays(): RelightMaskOverlay[] {
    if (!session) {
      return [];
    }
    return [{
      canvas: session.mask,
      color: RELIGHT_MASK_COLOR,
      outlineColor: RELIGHT_MASK_OUTLINE,
      active: true,
    }];
  }

  function getOverlayState(): RelightCanvasOverlayState | null {
    const activeSession = session;
    if (!activeSession) {
      return null;
    }
    return {
      lights: activeSession.lights.map((light) => ({
        id: light.id,
        x: light.x,
        y: light.y,
        color: light.color,
        intensity: light.intensity,
        direction: normalizeDirection(light.direction),
        selected: light.id === activeSession.selectedLightId,
      })),
      activeHandle: activeSession.dragging?.handle ?? null,
    };
  }

  function syncToolState() {
    updateToolButtons();
    updateSelectionModeButtons();
  }

  function hitTestLight(docX: number, docY: number, scale: number): { lightId: string; handle: RelightLightHandle } | null {
    if (!session) {
      return null;
    }
    const positionRadius = LIGHT_HIT_RADIUS / Math.max(scale, 0.0001);
    const directionRadius = DIRECTION_HANDLE_HIT_RADIUS / Math.max(scale, 0.0001);
    for (let i = session.lights.length - 1; i >= 0; i--) {
      const light = session.lights[i];
      const directionPoint = directionHandlePoint(light);
      if (directionPoint && Math.hypot(docX - directionPoint.x, docY - directionPoint.y) <= directionRadius) {
        return { lightId: light.id, handle: "direction" };
      }
      if (Math.hypot(docX - light.x, docY - light.y) <= positionRadius) {
        return { lightId: light.id, handle: "position" };
      }
    }
    return null;
  }

  function beginLightDrag(lightId: string, handle: RelightLightHandle): boolean {
    if (!session) {
      return false;
    }
    session.dragging = { lightId, handle };
    selectLight(lightId);
    return true;
  }

  function updateLightDrag(docX: number, docY: number): boolean {
    const activeSession = session;
    if (!activeSession?.dragging) {
      return false;
    }
    const dragging = activeSession.dragging;
    const light = activeSession.lights.find((entry) => entry.id === dragging.lightId);
    if (!light) {
      return false;
    }
    if (dragging.handle === "position") {
      light.x = Math.max(0, Math.min(activeSession.doc.width, docX));
      light.y = Math.max(0, Math.min(activeSession.doc.height, docY));
    } else {
      light.direction = normalizeDirection({ x: docX - light.x, y: docY - light.y });
      renderSelectedLightControls();
    }
    deps.renderCanvas();
    return true;
  }

  function endLightDrag() {
    if (!session) {
      return;
    }
    session.dragging = null;
  }

  function getDragCursor(docX: number, docY: number, scale: number): string | null {
    const hit = hitTestLight(docX, docY, scale);
    if (!hit) {
      return null;
    }
    return hit.handle === "direction" ? "crosshair" : "grab";
  }

  return {
    start,
    cancel,
    complete,
    isActive,
    getMaskPaintTarget,
    getMaskCanvas,
    getMaskOverlays,
    getOverlayState,
    syncToolState,
    hitTestLight,
    beginLightDrag,
    updateLightDrag,
    endLightDrag,
    getDragCursor,
  };
}
