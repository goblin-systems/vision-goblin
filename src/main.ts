import "@goblin-systems/goblin-design-system/style.css";
import "./styles.css";
import {
  closeModal,
  openModal,
  setupWindowControls,
  showToast as showGoblinToast,
} from "@goblin-systems/goblin-design-system";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  getDefaultSettings,
  getActivePalette,
  loadSettings,
  saveSettings,
  type ToolName,
  type VisionSettings,
} from "./settings";
import { byId, createAppDom } from "./app/dom";
import { createAdjustmentModalController } from "./app/adjustmentModalController";
import { createCanvasWorkspaceController } from "./app/canvasWorkspaceController";
import { createCaptureController } from "./app/captureController";
import { createDistortModalController } from "./app/distortModalController";
import { createDocumentWorkflowController } from "./app/documentWorkflowController";
import { createDocumentSession } from "./app/documentSession";
import { createEditorInteractionController } from "./app/editorInteractionController";
import { createGradientToolController } from "./app/gradientToolController";
import { createInspectorController } from "./app/inspectorController";
import { createIoController } from "./app/io";
import { createLayerPanelController } from "./app/layerPanelController";
import { createTextCanvasEditingController } from "./app/textCanvasEditingController";
import { buildEditorCommands } from "./app/registerEditorCommands";
import { createSelectionToolsController } from "./app/selectionToolsController";
import { createWorkspaceShellController, type WorkspaceShellController } from "./app/workspaceShellController";
import { applyTheme } from "./app/theme";
import type { UiTheme } from "./app/theme";
import { createAiController } from "./app/ai/controller";
import { createAiEditingController } from "./app/ai/editingController";
import { createAiMaskSessionController } from "./app/ai/aiMaskSession";
import { createRelightSessionController } from "./app/ai/relight/session";
import { createRelightWorkflowController } from "./app/ai/relight/controller";
import { configureDebugLogging, debugLog, getDebugLogPath, openDebugLogFolder, saveAiDebugImage } from "./logger";
import { beginDocumentOperation, cancelDocumentOperation, commitDocumentOperation, enforceHistoryBudget, markDocumentOperationChanged, pushHistory } from "./editor/history";
import { getResizeOffset } from "./editor/geometry";
import { addLayer, addAdjustmentLayer, addShapeLayer, addTextLayer, applyPathLayerAsClippingPath, convertSelectionToPathLayer, convertShapeLayerToPathLayer, getClippingPathApplicationSelection, getSelectedLayerIds, releaseCompoundPath, releaseLayerClippingPath, removeLayerClippingPath, setBackgroundLayerColor, setPathSubPathOperation } from "./editor/layers";
import type { AdjustmentKind, DocumentState, Layer, PathLayer, PointerState, ResizeAnchor } from "./editor/types";
import { createCanvasPointerController } from "./editor/canvasPointer";
import { createPathLayer, getLayerContext, refreshLayerCanvas, resizeCanvasDocument, restoreDocumentFromSnapshot, snapshotDocument, syncLayerSource } from "./editor/documents";
import { clamp } from "./editor/utils";
import { ADJUSTMENT_LABELS } from "./editor/adjustmentLayers";
import { convertToSmartObject } from "./editor/smartObject";
import { alignLeft, alignRight, alignTop, alignBottom, alignCenterH, alignCenterV, distributeH, distributeV, type AlignTarget } from "./editor/alignment";
import { togglePalette } from "./editor/commandPalette";
import { applySelectionClip, maskBoundingRect, resolveEffectiveSelectionMask, type SelectionMode } from "./editor/selection";
import { registerCommands, executeCommand, applyKeybindings, getCommand, getCommandExecutionStatus } from "./editor/commands";
import { createSelectionController } from "./editor/selectionController";
import { createTransformController } from "./editor/transformController";
import { createGoblinPersonalityController } from "./app/goblin/personalityController";
import { createPaletteController } from "./app/paletteController";
import {
  appendAnchorToPath,
  beginCreateAnchorDrag,
  beginPathPointDrag,
  clearPathEditorInteraction,
  closeOpenPath,
  createEmptyPathData,
  createPathEditorSession,
  deleteSelectedPathPoint,
  finalizeOpenPath,
  hasRenderablePath,
  hitTestPathData,
  insertAnchorOnSegment,
  movePathPoint,
  type PathEditorHit,
  type PathEditorSession,
} from "./editor/pathEditor";
import { rasterizePathLayerToSelectionMask } from "./editor/pathSelection";

const documentSession = createDocumentSession();
const documents = documentSession.documents;
const currentWindow = getCurrentWindow();

const dom = createAppDom();
const { editorCanvas, canvasStage, canvasWrap, fileOpenInput, aiMaskSessionMount } = dom;
const io = createIoController();

let settings = getDefaultSettings();
let maskEditTarget: string | null = null;
let alignTarget: AlignTarget = "selection";
let cloneSource: { x: number; y: number } | null = null;
let workspaceShellController: WorkspaceShellController;
let layerPanelController: ReturnType<typeof createLayerPanelController>;
let canvasWorkspaceController: ReturnType<typeof createCanvasWorkspaceController>;
let textCanvasEditingController: ReturnType<typeof createTextCanvasEditingController>;
let aiController: ReturnType<typeof createAiController>;
let aiEditingController: ReturnType<typeof createAiEditingController>;
let goblinPersonalityController: ReturnType<typeof createGoblinPersonalityController>;
let relightWorkflowController: ReturnType<typeof createRelightWorkflowController>;

const windowSubtitle = document.querySelector<HTMLElement>(".window-subtitle");
if (!windowSubtitle) {
  throw new Error("Missing .window-subtitle element");
}

function renderEditorState() {
  workspaceShellController.renderEditorState();
  textCanvasEditingController?.syncOverlayPosition();
}

function renderShellState() {
  workspaceShellController.renderShellState();
}

function renderToolState() {
  workspaceShellController.renderToolState();
}

function renderSettingsUI() {
  workspaceShellController.renderSettingsUI();
}

function updateBrushUI() {
  workspaceShellController.renderBrushUI();
}

function renderCanvas() {
  canvasWorkspaceController.renderCanvas();
}

function scheduleCanvasRender() {
  canvasWorkspaceController.scheduleCanvasRender();
}

function renderLayers(doc: DocumentState) {
  layerPanelController.renderLayers(doc);
}

function renderHistory(doc: DocumentState) {
  layerPanelController.renderHistory(doc);
}

function emitWorkspaceEvent(name: string, detail: Record<string, unknown>) {
  window.dispatchEvent(new CustomEvent(`vision-goblin:${name}`, { detail }));
}

function showToast(message: string, variant: "success" | "error" | "info" = "success") {
  showGoblinToast(message, variant, 2200, "app-toast");
}

function getActiveDocument(): DocumentState | null {
  return documentSession.getActiveDocument();
}

function getActiveLayer(doc: DocumentState): Layer | null {
  return documentSession.getActiveLayer(doc);
}

const selectionController = createSelectionController({
  getActiveDocument,
  getActiveLayer,
  getActiveTool: () => settings.activeTool,
  setActiveTool: (tool) => {
    settings.activeTool = tool;
  },
  renderEditorState,
  renderToolState,
  showToast,
  log: debugLog,
  snapshotDocument,
  getSelectionMaskTarget: () => aiMaskSessionController.getActiveChannelCanvas(),
});

const transformController = createTransformController({
  getActiveDocument,
  getActiveLayer,
  renderEditorState,
  showToast,
  getInput: (id) => byId<HTMLInputElement>(id),
});

let pointerState: PointerState = {
  mode: "none",
  lastDocX: 0,
  lastDocY: 0,
  startDocX: 0,
  startDocY: 0,
  startClientX: 0,
  startClientY: 0,
  startLayerX: 0,
  startLayerY: 0,
  startPanX: 0,
  startPanY: 0,
  startSelectionRect: null,
  startSelectionInverted: false,
  transformHandle: null,
  startLayerWidth: 0,
  startLayerHeight: 0,
  startScaleX: 1,
  startScaleY: 1,
  startCenterX: 0,
  startCenterY: 0,
  startPivotX: 0,
  startPivotY: 0,
  startRotateDeg: 0,
  startSkewXDeg: 0,
  startSkewYDeg: 0,
  startTextBoxWidth: 0,
  startTextBoxHeight: 0,
  cloneOffsetX: 0,
  cloneOffsetY: 0,
  creationLayerId: null,
};

let pathEditorSession: PathEditorSession = createPathEditorSession();

function getPathLayerById(doc: DocumentState, layerId: string | null): PathLayer | null {
  if (!layerId) {
    return null;
  }
  const layer = doc.layers.find((item) => item.id === layerId);
  return layer?.type === "path" ? layer : null;
}

function getPenOverlayState() {
  const doc = getActiveDocument();
  if (!doc || settings.activeTool !== "pen") {
    return null;
  }
  const openLayer = getPathLayerById(doc, pathEditorSession.openPathLayerId);
  const activeLayer = getActiveLayer(doc);
  const overlayLayer = openLayer ?? (activeLayer?.type === "path" ? activeLayer : null);
  if (!overlayLayer) {
    return null;
  }
  return {
    layer: overlayLayer,
    selectedPoint: pathEditorSession.selectedPoint,
    hoveredHit: pathEditorSession.hoveredHit,
    openPath: pathEditorSession.openPathLayerId === overlayLayer.id,
  };
}

function createPenPathLayer(doc: DocumentState) {
  const strokeColour = editorInteractionController.getBrushState().activeColour;
  const layer = createPathLayer(`Path ${doc.layers.length}`, createEmptyPathData(), {
    fill: null,
    stroke: {
      color: strokeColour,
      width: 2,
      lineCap: "round",
      lineJoin: "round",
    },
  });
  doc.layers.push(layer);
  doc.activeLayerId = layer.id;
  doc.selectedLayerIds = [layer.id];
  return layer;
}

function resetPathEditorSession() {
  pathEditorSession = createPathEditorSession();
}

function finalizePenPath(reason: "finalized" | "cancelled" = "finalized") {
  const doc = getActiveDocument();
  const layer = doc ? getPathLayerById(doc, pathEditorSession.openPathLayerId) : null;
  if (!doc || !layer) {
    resetPathEditorSession();
    renderEditorState();
    return false;
  }
  layer.pathData.path = finalizeOpenPath(layer.pathData.path);
  if (!hasRenderablePath(layer.pathData.path)) {
    doc.layers = doc.layers.filter((item) => item.id !== layer.id);
    if (doc.activeLayerId === layer.id) {
      doc.activeLayerId = doc.layers[doc.layers.length - 1]?.id ?? "";
      doc.selectedLayerIds = doc.activeLayerId ? [doc.activeLayerId] : [];
    }
    cancelDocumentOperation();
  } else {
    refreshLayerCanvas(layer);
    markDocumentOperationChanged();
    commitDocumentOperation(doc, "Created path layer");
  }
  resetPathEditorSession();
  renderEditorState();
  if (reason === "finalized") {
    showToast("Path finished", "success");
  }
  return true;
}

function deleteSelectedPenPoint() {
  const doc = getActiveDocument();
  const activeLayer = doc ? getActiveLayer(doc) : null;
  if (!doc || activeLayer?.type !== "path" || !pathEditorSession.selectedPoint) {
    return false;
  }
  beginDocumentOperation(snapshotDocument(doc));
  const result = deleteSelectedPathPoint(activeLayer.pathData.path, pathEditorSession.selectedPoint);
  activeLayer.pathData.path = result.pathData;
  refreshLayerCanvas(activeLayer);
  pathEditorSession = {
    ...pathEditorSession,
    selectedPoint: result.nextSelectedPoint,
    hoveredHit: null,
  };
  markDocumentOperationChanged();
  commitDocumentOperation(doc, "Edited path points");
  renderEditorState();
  return true;
}

function handlePenPointerDown(args: { doc: DocumentState; layer: Layer | null; point: { x: number; y: number }; scale: number }) {
  const openLayer = getPathLayerById(args.doc, pathEditorSession.openPathLayerId);
  const editableLayer = openLayer ?? (args.layer?.type === "path" ? args.layer : null);
  const pathHit = (editableLayer ? hitTestPathData(editableLayer.pathData.path, args.point, args.scale) : null) as PathEditorHit | null;

  if (openLayer && pathHit?.kind === "anchor" && pathHit.canClose) {
    openLayer.pathData.path = closeOpenPath(openLayer.pathData.path);
    refreshLayerCanvas(openLayer);
    markDocumentOperationChanged();
    commitDocumentOperation(args.doc, "Created path layer");
    resetPathEditorSession();
    renderEditorState();
    showToast("Path closed", "success");
    return true;
  }

  if (editableLayer && pathHit && pathEditorSession.openPathLayerId !== editableLayer.id) {
    pathEditorSession = {
      ...pathEditorSession,
      selectedPoint: pathHit.kind === "segment"
        ? null
        : { subPathIndex: pathHit.subPathIndex, anchorIndex: pathHit.anchorIndex, kind: pathHit.kind },
      hoveredHit: pathHit,
    };
    beginDocumentOperation(snapshotDocument(args.doc));
    if (pathHit.kind === "segment") {
      const inserted = insertAnchorOnSegment(editableLayer.pathData.path, pathHit);
      editableLayer.pathData.path = inserted.pathData;
      refreshLayerCanvas(editableLayer);
      markDocumentOperationChanged();
      pathEditorSession = {
        ...pathEditorSession,
        selectedPoint: inserted.ref,
        drag: beginPathPointDrag(editableLayer.id, editableLayer.pathData.path, {
          kind: "anchor",
          subPathIndex: inserted.ref.subPathIndex,
          anchorIndex: inserted.ref.anchorIndex,
          point: args.point,
          canClose: false,
          distanceSquared: 0,
        }, args.point),
      };
    } else {
      pathEditorSession = {
        ...pathEditorSession,
        drag: beginPathPointDrag(editableLayer.id, editableLayer.pathData.path, pathHit, args.point),
      };
    }
    pointerState.mode = "path-edit";
    canvasWrap.classList.add("is-dragging");
    renderEditorState();
    return true;
  }

  if (!openLayer) {
    beginDocumentOperation(snapshotDocument(args.doc));
    const nextLayer = createPenPathLayer(args.doc);
    const appended = appendAnchorToPath(nextLayer.pathData.path, args.point);
    nextLayer.pathData.path = appended.pathData;
    refreshLayerCanvas(nextLayer);
    markDocumentOperationChanged();
    pathEditorSession = {
      ...pathEditorSession,
      openPathLayerId: nextLayer.id,
      selectedPoint: appended.ref,
      hoveredHit: null,
      drag: beginCreateAnchorDrag(nextLayer.id, nextLayer.pathData.path, appended.ref, args.point, appended.previousAnchorIndex),
    };
    pointerState.mode = "path-edit";
    canvasWrap.classList.add("is-dragging");
    renderEditorState();
    return true;
  }

  const appended = appendAnchorToPath(openLayer.pathData.path, args.point);
  openLayer.pathData.path = appended.pathData;
  refreshLayerCanvas(openLayer);
  markDocumentOperationChanged();
  pathEditorSession = {
    ...pathEditorSession,
    selectedPoint: appended.ref,
    hoveredHit: null,
    drag: beginCreateAnchorDrag(openLayer.id, openLayer.pathData.path, appended.ref, args.point, appended.previousAnchorIndex),
  };
  pointerState.mode = "path-edit";
  canvasWrap.classList.add("is-dragging");
  renderEditorState();
  return true;
}

function handlePenPointerMove(args: { doc: DocumentState; layer: Layer | null; point: { x: number; y: number }; scale: number; mode: PointerState["mode"] }) {
  const activeLayer = getPathLayerById(args.doc, pathEditorSession.openPathLayerId)
    ?? (args.layer?.type === "path" ? args.layer : null);
  if (pathEditorSession.drag && activeLayer && pathEditorSession.drag.layerId === activeLayer.id) {
    activeLayer.pathData.path = movePathPoint(activeLayer.pathData.path, pathEditorSession.drag, args.point);
    refreshLayerCanvas(activeLayer);
    markDocumentOperationChanged();
    scheduleCanvasRender();
    return true;
  }
  if (settings.activeTool !== "pen" || args.mode !== "none" || !activeLayer) {
    return false;
  }
  const nextHit = hitTestPathData(activeLayer.pathData.path, args.point, args.scale) ?? null;
  const previous = JSON.stringify(pathEditorSession.hoveredHit);
  const next = JSON.stringify(nextHit);
  if (previous !== next) {
    pathEditorSession = { ...pathEditorSession, hoveredHit: nextHit };
    scheduleCanvasRender();
    return true;
  }
  return false;
}

function handlePenPointerUp(args: { doc: DocumentState }) {
  const drag = pathEditorSession.drag;
  if (!drag) {
    pathEditorSession = clearPathEditorInteraction(pathEditorSession);
    return true;
  }
  pathEditorSession = { ...pathEditorSession, drag: null };
  if (drag.type !== "create-anchor") {
    commitDocumentOperation(args.doc, "Edited path points");
  }
  renderEditorState();
  return true;
}

function getEffectiveMarqueeMode(): SelectionMode {
  return selectionController.getEffectiveMarqueeMode();
}

function getCapturedOrEffectiveMode(): SelectionMode {
  return selectionController.getCapturedOrEffectiveMode();
}

function getMarqueeModifiers() {
  return selectionController.getMarqueeModifiers(editorInteractionController.getModifierState());
}

function syncTransformInputs() {
  transformController.syncInputs();
}

function ensureTransformDraft(doc: DocumentState, layer: Layer) {
  const intent = settings.activeTool === "text" && layer.type === "text" ? "text-layout" : "layer";
  return transformController.ensureDraft(doc, layer, intent);
}

function ensureTransformDraftForActiveLayer() {
  return transformController.ensureDraftForActiveLayer();
}

function ensureTransformDraftForActiveLayerWithIntent(intent: "layer" | "text-layout") {
  return transformController.ensureDraftForActiveLayerWithIntent(intent);
}

function cancelTransformDraft(showMessage = true) {
  transformController.cancel(showMessage);
}

function commitTransformDraft() {
  transformController.commit();
}

function updateTransformDraftInputs() {
  transformController.updateDraftFromInputs();
}

async function toggleCanvasSetting(key: "showCheckerboard" | "showGrid" | "snapEnabled", enabledLabel: string, disabledLabel: string) {
  const nextValue = !settings[key];
  await persistSettings({ ...settings, [key]: nextValue });
  showToast(nextValue ? enabledLabel : disabledLabel, "info");
}

function completeLassoSelection() {
  selectionController.completeLassoSelection(pointerState.startDocX, pointerState.startDocY);
}

function clearSelection(showMessage = false) {
  selectionController.clearSelection(showMessage);
}

function selectEntireCanvas() {
  selectionController.selectEntireCanvas();
}

function invertSelection() {
  selectionController.invertSelection();
}

function magicWandSelect(docX: number, docY: number) {
  selectionController.magicWandSelect(docX, docY);
}

function setMarqueeMode(nextMode: SelectionMode) {
  selectionController.setMarqueeMode(nextMode);
}

function setMarqueeSides(sides: number) {
  selectionController.setMarqueeSides(sides);
}

function updateMarqueeModeFromModifiers(ctrlKey: boolean, shiftKey: boolean, altKey: boolean) {
  selectionController.updateMarqueeModeFromModifiers(ctrlKey, shiftKey, altKey);
}

function setTransformMode(nextMode: "scale" | "rotate") {
  transformController.setMode(nextMode);
}

const documentWorkflowController = createDocumentWorkflowController({
  documentSession,
  io,
  getSettings: () => settings,
  persistSettings,
  renderEditorState,
  showToast,
  log: debugLog,
  emitWorkspaceEvent,
  requestFileOpenFallback: () => fileOpenInput.click(),
  onDocumentActivated: () => {
    maskEditTarget = null;
  },
  hasActiveTransform: () => !!transformController.getDraft(),
  cancelActiveTransform: cancelTransformDraft,
});

const aiMaskSessionController = createAiMaskSessionController({
  mountRoot: aiMaskSessionMount,
  getActiveTool: () => settings.activeTool,
  setActiveTool: (tool) => {
    settings = { ...settings, activeTool: tool };
    renderEditorState();
  },
  setSelectionMode: (mode) => setMarqueeMode(mode),
  getSelectionMode: () => getCapturedOrEffectiveMode(),
  renderCanvas,
  renderEditorState,
  showToast,
});

let relightSessionController: ReturnType<typeof createRelightSessionController>;

relightSessionController = createRelightSessionController({
  mountRoot: aiMaskSessionMount,
  getActiveTool: () => settings.activeTool,
  setActiveTool: (tool) => {
    settings = { ...settings, activeTool: tool };
    renderEditorState();
  },
  setSelectionMode: (mode) => setMarqueeMode(mode),
  getSelectionMode: () => getCapturedOrEffectiveMode(),
  renderCanvas,
  renderEditorState,
  showToast,
});

const editorInteractionController = createEditorInteractionController({
  canvasStage,
  getDocuments: () => documents,
  getActiveDocument,
  getActiveTool: () => settings.activeTool,
  getPointerState: () => pointerState,
  getTransformDraft: () => transformController.getDraft(),
  ensureTransformDraftForActiveLayer,
  ensureTransformDraftForActiveLayerWithIntent,
  updateTransformDraftInputs,
  commitTransformDraft,
  cancelTransformDraft,
  setTransformMode: (mode, announce) => transformController.setMode(mode, announce),
  updateMarqueeModeFromModifiers,
  clearSelection,
  deleteSelectedArea,
  completeLassoSelection,
  addPastedImageToActiveDocument: (name, blob) => documentWorkflowController.addBlobAsLayerToActiveDocument(name, blob),
  loadImageFromDrop: (file) => documentWorkflowController.loadImageFromFileInput(file),
  setMagicWandTolerance: (value) => selectionController.setMagicWandTolerance(value),
  setMagicWandContiguous: (value) => selectionController.setMagicWandContiguous(value),
  renderEditorState,
  renderToolState,
  renderBrushUI: updateBrushUI,
  swapPaletteColours: () => paletteController.swapPrimarySecondary(),
  isRelightSessionActive: () => relightSessionController.isActive(),
  completeRelightSession: () => {
    relightSessionController.complete();
  },
  cancelRelightSession: () => {
    relightSessionController.cancel();
  },
  isAiMaskSessionActive: () => aiMaskSessionController.isActive(),
  completeAiMaskSession: () => {
    aiMaskSessionController.complete();
  },
  cancelAiMaskSession: () => {
    aiMaskSessionController.cancel();
  },
  isPenPathOpen: () => pathEditorSession.openPathLayerId !== null,
  finalizePenPath: () => finalizePenPath(),
  deleteSelectedPenPoint: () => settings.activeTool === "pen" && deleteSelectedPenPoint(),
  showToast,
  log: debugLog,
});

const paletteController = createPaletteController({
  getSettings: () => settings,
  persistSettings: async (next, message) => {
    settings = next;
    await saveSettings(settings);
    if (message) debugLog(message, "INFO");
  },
  setActiveColour: (colour) => editorInteractionController.setActiveColour(colour),
  getActiveColour: () => editorInteractionController.getBrushState().activeColour,
  showToast,
});

const captureController = createCaptureController({
  getSettings: () => settings,
  executeCommand,
  openDocumentFromBlob: documentWorkflowController.openDocumentFromBlob,
  addBlobAsLayerToActiveDocument: documentWorkflowController.addBlobAsLayerToActiveDocument,
  applyPickedColour: (colour) => {
    editorInteractionController.setActiveColour(colour);
  },
  showToast,
  log: debugLog,
});

const canvasPointer = createCanvasPointerController({
  editorCanvas,
  canvasWrap,
  getActiveDocument,
  getActiveLayer,
  getActiveTool: () => settings.activeTool,
  isTextEditingActive: () => textCanvasEditingController?.isEditing() ?? false,
  commitTransformDraft,
  cancelTransformDraft,
  getBrushState: () => editorInteractionController.getBrushState(),
  getSelectionMode: () => getCapturedOrEffectiveMode(),
  getMarqueeShape: () => selectionController.getMarqueeSides(),
  getMarqueeModifiers,
  getTransformMode: () => transformController.getMode(),
  ensureTransformDraft,
  getTransformDraft: () => transformController.getDraft(),
  syncTransformInputs,
  getSpacePressed: () => editorInteractionController.getModifierState().spacePressed,
  snapLayerPosition: (layer, rawX, rawY) => canvasWorkspaceController.snapLayerPosition(layer, rawX, rawY),
  pointerState,
  renderCanvas,
  scheduleCanvasRender,
  renderEditorState,
  onColourPicked: (colour) => {
    editorInteractionController.setActiveColour(colour);
    showToast(`Sampled ${colour}`);
    goblinPersonalityController.signal({ type: "eyedropper-sampled" });
  },
  getCloneSource: () => cloneSource,
  setCloneSource: (source) => {
    cloneSource = source;
    if (source) showToast(`Clone source set at ${Math.round(source.x)},${Math.round(source.y)}`);
  },
  onLassoPoint: (x, y) => {
    const doc = getActiveDocument();
    if (!doc?.selectionPath || doc.selectionPath.closed) return;
    doc.selectionPath.points.push({ x, y });
  },
   onLassoComplete: completeLassoSelection,
    getCustomPaintTarget: () => relightSessionController.getMaskPaintTarget() ?? aiMaskSessionController.getPaintTarget(),
    getMaskEditTarget: () => maskEditTarget,
    getQuickMaskCanvas: () => selectionController.getQuickMaskCanvas(),
  onCreateTextLayer: (x, y) => {
    const doc = getActiveDocument();
    if (!doc) return null;
    if (transformController.getDraft()) cancelTransformDraft(false);
    const background = doc.layers[0]?.fillColor?.toUpperCase() ?? null;
    const activeColour = editorInteractionController.getBrushState().activeColour;
    const nextTextColour = background && background === activeColour.toUpperCase()
      ? (background === "#FFFFFF" ? "#111111" : "#FFFFFF")
      : activeColour;
    const layer = addTextLayer(doc, Math.round(x), Math.round(y), undefined, {
      fillColor: nextTextColour,
    });
    debugLog(`Added text layer '${layer.name}'`, "INFO");
    renderEditorState();
    showToast("Added text layer");
    goblinPersonalityController.signal({ type: "layer-created" });
    return layer;
  },
  onCreateShapeLayer: (x, y) => {
    const doc = getActiveDocument();
    if (!doc) return null;
    if (transformController.getDraft()) cancelTransformDraft(false);
    const layer = addShapeLayer(doc, editorInteractionController.getActiveShapeKind(), Math.round(x), Math.round(y));
    debugLog(`Added shape layer '${layer.name}'`, "INFO");
    renderEditorState();
    showToast(`Added ${editorInteractionController.getActiveShapeKind()}`);
    goblinPersonalityController.signal({ type: "layer-created" });
    return layer;
  },
  onLayerCreationCommitted: (layer) => {
    if (layer.type === "text") {
      textCanvasEditingController.beginEditingActiveTextLayer();
    }
  },
   showToast,
   log: debugLog,
   getSelectionMaskTarget: () => relightSessionController.getMaskCanvas() ?? aiMaskSessionController.getActiveChannelCanvas(),
   getCustomPointerOverlayHandler: () => {
     const doc = getActiveDocument();
     if (!doc || !relightSessionController.isActive()) {
       return null;
     }
     return {
       hitTest: (docX, docY, scale) => {
         const hit = relightSessionController.hitTestLight(docX, docY, scale);
         if (!hit) {
           return null;
         }
         return {
           cursor: hit.handle === "direction" ? "crosshair" : "grab",
           beginDrag: () => relightSessionController.beginLightDrag(hit.lightId, hit.handle),
         };
       },
       dragTo: (docX, docY) => relightSessionController.updateLightDrag(docX, docY),
        endDrag: () => relightSessionController.endLightDrag(),
      };
    },
   handlePathPointerDown: (args) => handlePenPointerDown(args),
   handlePathPointerMove: (args) => handlePenPointerMove(args),
   handlePathPointerUp: (args) => handlePenPointerUp(args),
});

function getEditorContext(): CanvasRenderingContext2D {
  const ctx = editorCanvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D context unavailable for editor canvas");
  }
  return ctx;
}

const adjustmentModalController = createAdjustmentModalController({
  getActiveDocument,
  getActiveLayer,
  renderCanvas,
  renderEditorState,
  showToast,
});

const selectionToolsController = createSelectionToolsController({
  getActiveDocument,
  renderEditorState,
  showToast,
  toggleQuickMaskSession: () => selectionController.toggleQuickMask(),
});

const distortModalController = createDistortModalController({
  getActiveDocument,
  getActiveLayer,
  renderEditorState,
  showToast,
});

const gradientToolController = createGradientToolController({
  getActiveDocument,
  getActiveLayer,
  getGradientPaletteColours: () => getActivePalette(settings).colours,
  renderEditorState,
  showToast,
});

const inspectorController = createInspectorController({
  getActiveDocument,
  getActiveLayer,
  getMaskEditTarget: () => maskEditTarget,
  setMaskEditTarget: (layerId) => {
    maskEditTarget = layerId;
  },
  renderEditorState,
  releaseActiveLayerClippingPath: handleReleaseClippingPath,
  removeActiveLayerClippingPath: handleRemoveClippingPath,
  showToast,
  log: debugLog,
  openGradientEditorForText: gradientToolController.openGradientEditorForText,
});

layerPanelController = createLayerPanelController({
  getActiveDocument,
  clearMaskEditTarget: () => {
    maskEditTarget = null;
  },
  getConfirmLayerDeletion: () => settings.confirmLayerDeletion,
  getActiveTransformLayerId: () => transformController.getDraft()?.layerId ?? null,
  cancelTransformDraft,
  renderEditorState,
  showToast,
  log: debugLog,
});

canvasWorkspaceController = createCanvasWorkspaceController({
  canvasWrap,
  editorCanvas,
  getEditorContext,
  getSettings: () => settings,
  getActiveDocument,
  getActiveLayer,
  getBrushState: () => editorInteractionController.getBrushState(),
  adjustBrushSize: (delta) => editorInteractionController.adjustBrushSize(delta),
  getPointerState: () => pointerState,
  getTransformDraft: () => transformController.getDraft(),
  getEffectiveMarqueeMode,
  getMarqueeSides: () => selectionController.getMarqueeSides(),
  getMarqueeModifiers,
  getQuickMaskOverlay: () => selectionController.getQuickMaskOverlay(),
  getMaskOverlays: () => [
    ...aiMaskSessionController.getMaskOverlays(),
    ...relightSessionController.getMaskOverlays(),
  ],
  getRelightOverlay: () => relightSessionController.getOverlayState(),
  getPathOverlay: () => getPenOverlayState(),
  renderShellState,
  renderEditorState,
  updateMarqueeModeFromModifiers,
  captureSelectionMode: () => selectionController.captureSelectionMode(),
  canvasPointer,
  resetView: resetCanvasView,
  showToast,
  log: debugLog,
  getHiddenLayerId: () => textCanvasEditingController?.getHiddenLayerId() ?? null,
  onAfterCanvasRender: () => {
    textCanvasEditingController?.syncOverlayPosition();
  },
});

textCanvasEditingController = createTextCanvasEditingController({
  editorCanvas,
  canvasWrap,
  getActiveDocument,
  getActiveLayer,
  getActiveTool: () => settings.activeTool,
  getTransformDraft: () => transformController.getDraft(),
  commitTransformDraft,
  cancelTransformDraft,
  renderEditorState,
  showToast,
  log: debugLog,
});

workspaceShellController = createWorkspaceShellController({
  canvasStage,
  canvasWrap,
  getSettings: () => settings,
  applySettings,
  persistSettings,
  getDocuments: () => documents,
  getActiveDocument,
  getActiveDocumentId: () => documentSession.activeDocumentId,
  getActiveLayer,
  getSelectedLayerCount: (doc) => getSelectedLayerIds(doc).length,
  getActiveShapeKind: () => editorInteractionController.getActiveShapeKind(),
  getMarqueeSides: () => selectionController.getMarqueeSides(),
  getEffectiveMarqueeMode,
  getTransformMode: () => transformController.getMode(),
  getTransformIntent: () => transformController.getDraft()?.intent ?? null,
  isQuickMaskActive: () => selectionController.isQuickMaskActive(),
  getTransformDraftLayerId: () => transformController.getDraft()?.layerId ?? null,
  syncTransformInputs,
  cancelTransformDraft,
  commitTransformDraft,
  setMarqueeSides,
  setMarqueeMode,
  setTransformMode,
  renderCanvas,
  renderLayers,
  renderHistory,
  renderInspector: (doc) => inspectorController.render(doc),
  renderRecentMenus: () => documentWorkflowController.renderRecentMenus(),
  onActivateDocument: (documentId) => {
    documentWorkflowController.activateDocument(documentId);
  },
  onCloseDocument: async (documentId) => {
    await documentWorkflowController.closeDocument(documentId);
  },
  onToolChanged: (tool) => {
    emitWorkspaceEvent("tool-changed", { tool });
    if (tool === "gradient") {
      gradientToolController.openGradientToolModal();
    }
  },
  emitWorkspaceEvent,
  onAppNavSelect: async (id) => {
    const handled = await documentWorkflowController.handleRecentNavSelection(id);
    if (!handled) {
      const executed = executeCommand(id);
      if (!executed) {
        const status = getCommandExecutionStatus(id);
        if (status === "missing") {
          debugLog(`App nav command '${id}' is not registered`, "WARN");
          return;
        }
        const command = getCommand(id);
        debugLog(`App nav command '${id}' is currently disabled`, "WARN");
        showToast(command ? `${command.label} is unavailable right now.` : "That action is unavailable right now.", "info");
      }
    }
  },
  getBrushUiState: () => editorInteractionController.getBrushState(),
  configureAutosaveTimer: () => documentWorkflowController.configureAutosaveTimer(),
  openDebugLogFolder,
  getDebugLogPath,
  showToast,
  log: debugLog,
  setTheme,
});

function resetDocumentsToStarters() {
  documentSession.resetToStarterDocuments(settings.defaultZoom);
  debugLog(`Loaded ${documents.length} starter documents`, "INFO");
}

async function switchTool(tool: ToolName) {
  const activeDraft = transformController.getDraft();
  if (activeDraft) {
    const keepDraft = (tool === "transform" && activeDraft.intent === "layer")
      || (tool === "text" && activeDraft.intent === "text-layout");
    if (!keepDraft) {
      commitTransformDraft();
    }
  }
  if (tool !== "pen" && pathEditorSession.openPathLayerId) {
    finalizePenPath("cancelled");
  }
  await persistSettings({ ...settings, activeTool: tool });
  renderEditorState();
  if (tool === "gradient") {
    gradientToolController.openGradientToolModal();
  }
}

async function renameCanvas() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No canvas to rename", "error");
    return;
  }

  const nextName = await layerPanelController.requestCanvasName(doc.name);
  if (!nextName || nextName === doc.name) {
    return;
  }

  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  doc.name = nextName;
  doc.dirty = true;
  pushHistory(doc, `Renamed canvas to ${nextName}`);
  debugLog(`Renamed canvas '${doc.id}' to '${nextName}'`, "INFO");
  renderEditorState();
  showToast(`Renamed canvas to ${nextName}`);
}

function resetCanvasView() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document to reset", "error");
    return;
  }
  doc.zoom = settings.defaultZoom;
  doc.panX = 0;
  doc.panY = 0;
  debugLog(`View reset for '${doc.name}'`, "INFO");
  renderEditorState();
}

function resizeActiveCanvas() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document to resize", "error");
    return;
  }

  const nextWidth = Math.max(1, Number(byId<HTMLInputElement>("canvas-width-input").value));
  const nextHeight = Math.max(1, Number(byId<HTMLInputElement>("canvas-height-input").value));
  const anchor = byId<HTMLSelectElement>("canvas-resize-anchor").value as ResizeAnchor;
  if (!Number.isFinite(nextWidth) || !Number.isFinite(nextHeight)) {
    showToast("Enter valid canvas dimensions", "error");
    return;
  }
  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  const offset = getResizeOffset(anchor, doc.width, doc.height, Math.round(nextWidth), Math.round(nextHeight));
  resizeCanvasDocument(doc, Math.round(nextWidth), Math.round(nextHeight), offset);
  pushHistory(doc, `Resized canvas to ${Math.round(nextWidth)}x${Math.round(nextHeight)} from ${anchor}`);
  debugLog(`Resized canvas for '${doc.name}' to ${Math.round(nextWidth)}x${Math.round(nextHeight)} from ${anchor}`, "INFO");
  renderEditorState();
}

function openSettingsModal(modalId: string) {
  const backdrop = byId<HTMLElement>(modalId);
  openModal({ backdrop });
}

function openResizeCanvasModal() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document to resize", "error");
    return;
  }

  const backdrop = byId<HTMLElement>("resize-canvas-modal");
  const widthInput = byId<HTMLInputElement>("canvas-width-input");
  const heightInput = byId<HTMLInputElement>("canvas-height-input");
  const anchorInput = byId<HTMLSelectElement>("canvas-resize-anchor");
  const submitBtn = byId<HTMLButtonElement>("resize-canvas-submit-btn");

  widthInput.value = String(doc.width);
  heightInput.value = String(doc.height);
  anchorInput.value = "center";

  let settled = false;
  const onSubmit = () => {
    closeModal({ backdrop });
    resizeActiveCanvas();
    finish();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      onSubmit();
    }
  };
  const cleanup = () => {
    submitBtn.removeEventListener("click", onSubmit);
    widthInput.removeEventListener("keydown", onKeyDown);
    heightInput.removeEventListener("keydown", onKeyDown);
    anchorInput.removeEventListener("keydown", onKeyDown);
  };
  const finish = () => {
    if (settled) return;
    settled = true;
    cleanup();
  };

  submitBtn.addEventListener("click", onSubmit);
  widthInput.addEventListener("keydown", onKeyDown);
  heightInput.addEventListener("keydown", onKeyDown);
  anchorInput.addEventListener("keydown", onKeyDown);
  openModal({
    backdrop,
    acceptBtnSelector: ".modal-never",
    onReject: finish,
  });
  requestAnimationFrame(() => widthInput.focus());
}

async function applySettings(next: VisionSettings) {
  settings = next;
  await saveSettings(settings);
  workspaceShellController.syncFromSettings();
  aiController.render();
}

async function persistSettings(next: VisionSettings, message?: string) {
  const debugChanged = next.debugLoggingEnabled !== settings.debugLoggingEnabled;
  const keybindingsChanged = JSON.stringify(next.keybindings) !== JSON.stringify(settings.keybindings);
  settings = next;
  await saveSettings(settings);
  if (debugChanged) {
    await configureDebugLogging(settings.debugLoggingEnabled);
    debugLog(`Debug logging ${settings.debugLoggingEnabled ? "enabled" : "disabled"}`, "INFO");
  }
  if (keybindingsChanged) {
    applyKeybindings(settings.keybindings);
    workspaceShellController.updateToolTooltips();
    await captureController.refreshGlobalShortcuts();
  }
  workspaceShellController.syncFromSettings();
  aiController.render();
  if (message) {
    showToast(message);
  }
}

async function setTheme(theme: UiTheme): Promise<void> {
  applyTheme(theme);
  settings = { ...settings, uiTheme: theme };
  await saveSettings(settings);
  renderEditorState();
}

async function handleUndo() {
  if (transformController.getDraft()) {
    cancelTransformDraft(false);
  }
  const doc = getActiveDocument();
  if (!doc || doc.undoStack.length === 0) {
    debugLog("Undo requested with empty stack", "WARN");
    showToast("Nothing to undo");
    return;
  }

  const current = snapshotDocument(doc);
  const previous = doc.undoStack.pop();
  if (!previous) {
    return;
  }

  doc.redoStack.push(current);
  enforceHistoryBudget(doc);
  await restoreDocumentFromSnapshot(doc, previous);
  doc.historyIndex = Math.min(doc.historyIndex + 1, doc.history.length);
  debugLog(`Undo applied for document '${doc.name}'`, "INFO");
  renderEditorState();
  goblinPersonalityController.signal({ type: "undo-succeeded" });
}

async function handleRedo() {
  if (transformController.getDraft()) {
    cancelTransformDraft(false);
  }
  const doc = getActiveDocument();
  if (!doc || doc.redoStack.length === 0) {
    debugLog("Redo requested with empty stack", "WARN");
    showToast("Nothing to redo");
    return;
  }

  const current = snapshotDocument(doc);
  const next = doc.redoStack.pop();
  if (!next) {
    return;
  }

  doc.undoStack.push(current);
  enforceHistoryBudget(doc);
  await restoreDocumentFromSnapshot(doc, next);
  doc.historyIndex = Math.max(doc.historyIndex - 1, 0);
  debugLog(`Redo applied for document '${doc.name}'`, "INFO");
  renderEditorState();
}

function deleteSelectedArea() {
  if (transformController.getDraft()) {
    commitTransformDraft();
  }
  const doc = getActiveDocument();
  if (!doc?.selectionRect) {
    return;
  }
  const layer = getActiveLayer(doc);
  if (!layer || layer.locked || layer.isBackground) {
    showToast("Select an editable layer to clear the selection", "error");
    return;
  }

  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  const ctx = getLayerContext(layer);

  if (doc.selectionMask) {
    const tmp = document.createElement("canvas");
    tmp.width = layer.canvas.width;
    tmp.height = layer.canvas.height;
    const tmpCtx = tmp.getContext("2d");
    if (!tmpCtx) {
      return;
    }
    tmpCtx.fillStyle = "#fff";
    tmpCtx.fillRect(0, 0, tmp.width, tmp.height);
    tmpCtx.globalCompositeOperation = doc.selectionInverted ? "destination-out" : "destination-in";
    tmpCtx.drawImage(doc.selectionMask, -layer.x, -layer.y);
    ctx.globalCompositeOperation = "destination-out";
    ctx.drawImage(tmp, 0, 0);
    ctx.globalCompositeOperation = "source-over";
  } else {
    ctx.save();
    applySelectionClip(ctx, doc.selectionRect, doc.selectionShape, doc.selectionInverted, doc.selectionPath, layer.x, layer.y, layer.canvas.width, layer.canvas.height);
    ctx.clearRect(0, 0, layer.canvas.width, layer.canvas.height);
    ctx.restore();
  }

  syncLayerSource(layer);
  pushHistory(doc, "Cleared selected area");
  debugLog(`Cleared selected area on layer '${layer.name}'`, "INFO");
  renderEditorState();
  showToast("Selection cleared from layer", "success");
}

function handleAddAdjustmentLayer(kind: AdjustmentKind) {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document open", "error");
    return;
  }
  const layer = addAdjustmentLayer(doc, kind);
  debugLog(`Added adjustment layer '${layer.name}' (${kind}) to '${doc.name}'`, "INFO");
  showToast(`Added ${ADJUSTMENT_LABELS[kind]} adjustment layer`, "success");
  renderEditorState();
  goblinPersonalityController.signal({ type: "layer-created" });
}

function handleConvertToSmartObject() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document open", "error");
    return;
  }
  const layer = getActiveLayer(doc);
  if (!layer || layer.type !== "raster") {
    showToast("Select a raster layer to convert", "error");
    return;
  }
  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  const smart = convertToSmartObject(doc.layers, layer.id);
  if (!smart) {
    showToast("Could not convert layer", "error");
    return;
  }
  doc.dirty = true;
  pushHistory(doc, `Converted '${smart.name}' to smart object`);
  debugLog(`Converted '${smart.name}' to smart object`, "INFO");
  showToast(`Converted '${smart.name}' to smart object`, "success");
  renderEditorState();
}

function handleConvertShapeToPath() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document open", "error");
    return;
  }
  const layer = getActiveLayer(doc);
  if (!layer || layer.type !== "shape") {
    showToast("Select a shape layer to convert", "error");
    return;
  }
  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  const converted = convertShapeLayerToPathLayer(doc.layers, layer.id);
  if (!converted || converted.type !== "path") {
    showToast("Could not convert shape", "error");
    return;
  }
  doc.activeLayerId = converted.id;
  doc.selectedLayerIds = doc.selectedLayerIds.includes(converted.id) ? [...doc.selectedLayerIds] : [];
  doc.dirty = true;
  pushHistory(doc, `Converted '${converted.name}' to path`);
  debugLog(`Converted shape layer '${converted.name}' to path`, "INFO");
  showToast(`Converted '${converted.name}' to path`, "success");
  renderEditorState();
}

function handleConvertPathToSelection() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document open", "error");
    return;
  }
  const layer = getActiveLayer(doc);
  if (!layer || layer.type !== "path") {
    showToast("Select a path layer to convert", "error");
    return;
  }
  const mask = rasterizePathLayerToSelectionMask(doc, layer);
  if (!mask) {
    showToast("Path has no filled selection area", "info");
    return;
  }
  const bounds = maskBoundingRect(mask);
  if (!bounds) {
    showToast("Path has no filled selection area", "info");
    return;
  }
  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  doc.selectionMask = mask;
  doc.selectionRect = bounds;
  doc.selectionShape = "rect";
  doc.selectionPath = null;
  doc.selectionInverted = false;
  doc.dirty = true;
  pushHistory(doc, `Converted '${layer.name}' to selection`);
  debugLog(`Converted path layer '${layer.name}' to selection`, "INFO");
  showToast(`Converted '${layer.name}' to selection`, "success");
  renderEditorState();
}

function handleConvertSelectionToPath() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document open", "error");
    return;
  }
  if (!resolveEffectiveSelectionMask(doc)) {
    showToast("Create a selection to convert", "error");
    return;
  }
  const layer = convertSelectionToPathLayer(doc);
  if (!layer) {
    showToast("Could not convert selection", "error");
    return;
  }
  debugLog(`Converted selection to path layer '${layer.name}'`, "INFO");
  showToast(`Converted selection to path`, "success");
  renderEditorState();
}

function handleApplyClippingPath() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document open", "error");
    return;
  }
  const selection = getClippingPathApplicationSelection(doc);
  if (!selection) {
    showToast("Select one path layer and one clip-capable target layer", "error");
    return;
  }
  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  const applied = applyPathLayerAsClippingPath(doc, selection.pathLayer.id, selection.targetLayer.id);
  if (!applied) {
    doc.undoStack.pop();
    showToast("Could not apply clipping path", "error");
    return;
  }
  doc.dirty = true;
  pushHistory(doc, `Applied '${applied.pathLayer.name}' as clipping path to '${applied.targetLayer.name}'`);
  showToast("Clipping path applied", "success");
  renderEditorState();
}

function handleReleaseClippingPath() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document open", "error");
    return;
  }
  const layer = getActiveLayer(doc);
  if (!layer?.clippingPath) {
    showToast("Select a layer with a clipping path", "error");
    return;
  }
  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  const released = releaseLayerClippingPath(doc, layer.id);
  if (!released) {
    doc.undoStack.pop();
    showToast("Could not release clipping path", "error");
    return;
  }
  doc.dirty = true;
  pushHistory(doc, `Released clipping path from '${layer.name}'`);
  showToast("Clipping path released", "success");
  renderEditorState();
}

function handleRemoveClippingPath() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document open", "error");
    return;
  }
  const layer = getActiveLayer(doc);
  if (!layer?.clippingPath) {
    showToast("Select a layer with a clipping path", "error");
    return;
  }
  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  if (!removeLayerClippingPath(layer)) {
    doc.undoStack.pop();
    showToast("Could not remove clipping path", "error");
    return;
  }
  doc.dirty = true;
  pushHistory(doc, `Removed clipping path from '${layer.name}'`);
  showToast("Clipping path removed", "success");
  renderEditorState();
}

function handleReleaseCompoundPath() {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document open", "error");
    return;
  }
  const layer = getActiveLayer(doc);
  if (!layer || layer.type !== "path") {
    showToast("Select a path layer", "error");
    return;
  }
  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  releaseCompoundPath(layer);
  refreshLayerCanvas(layer);
  doc.dirty = true;
  pushHistory(doc, `Released compound path on '${layer.name}'`);
  showToast("Compound path released", "success");
  renderEditorState();
}

function handleSetPathSubPathOperation(operation: "add" | "subtract") {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document open", "error");
    return;
  }
  const layer = getActiveLayer(doc);
  if (!layer || layer.type !== "path") {
    showToast("Select a path layer", "error");
    return;
  }
  const targetIndex = layer.pathData.textOnPath?.subPathIndex ?? 0;
  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  if (!setPathSubPathOperation(layer, targetIndex, operation)) {
    doc.undoStack.pop();
    showToast("Select a valid subpath first", "error");
    return;
  }
  refreshLayerCanvas(layer);
  doc.dirty = true;
  pushHistory(doc, `Set subpath ${targetIndex + 1} to ${operation}`);
  showToast(`Subpath set to ${operation}`, "success");
  renderEditorState();
}

function executeAlignment(kind: "left" | "right" | "top" | "bottom" | "center-h" | "center-v" | "distribute-h" | "distribute-v") {
  const doc = getActiveDocument();
  if (!doc) {
    showToast("No document open", "error");
    return;
  }
  const ids = getSelectedLayerIds(doc);
  doc.undoStack.push(snapshotDocument(doc));
  doc.redoStack = [];
  let moved = false;
  switch (kind) {
    case "left": moved = alignLeft(doc, ids, alignTarget); break;
    case "right": moved = alignRight(doc, ids, alignTarget); break;
    case "top": moved = alignTop(doc, ids, alignTarget); break;
    case "bottom": moved = alignBottom(doc, ids, alignTarget); break;
    case "center-h": moved = alignCenterH(doc, ids, alignTarget); break;
    case "center-v": moved = alignCenterV(doc, ids, alignTarget); break;
    case "distribute-h": moved = distributeH(doc, ids); break;
    case "distribute-v": moved = distributeV(doc, ids); break;
  }
  if (moved) {
    doc.dirty = true;
    pushHistory(doc, `Align ${kind}`);
    renderEditorState();
  } else {
    doc.undoStack.pop();
    showToast("Nothing to align", "info");
  }
}

function registerEditorCommands() {
  registerCommands(buildEditorCommands({
    getSettings: () => settings,
    getActiveDocument,
    getActiveLayer,
    createNewDocumentFlow: documentWorkflowController.createNewDocumentFlow,
    handleOpenImage: documentWorkflowController.handleOpenImage,
    handleOpenProject: documentWorkflowController.handleOpenProject,
    duplicateActiveDocument: documentWorkflowController.duplicateActiveDocument,
    copyActiveDocumentToClipboard: documentWorkflowController.copyActiveDocumentToClipboard,
    tryPasteImageFromClipboard: async () => {
      const pasted = await documentWorkflowController.tryPasteImageFromClipboard();
      if (!pasted) showToast("Use Ctrl+V after copying an image if paste is blocked", "info");
      return pasted;
    },
    handleSaveProject: documentWorkflowController.handleSaveProject,
    handleExportImage: documentWorkflowController.handleExportImage,
    handleUndo,
    handleRedo,
    renameCanvas,
    openResizeCanvasModal,
    resetCanvasView,
    toggleCanvasSetting,
    selectEntireCanvas,
    clearSelection,
    invertSelection,
    deleteSelectedArea,
    openColorRangeModal: selectionToolsController.openColorRangeModal,
    openRefineEdgeModal: selectionToolsController.openRefineEdgeModal,
    toggleQuickMask: selectionToolsController.toggleQuickMask,
    openBrightnessContrastModal: adjustmentModalController.openBrightnessContrastModal,
    openHueSaturationModal: adjustmentModalController.openHueSaturationModal,
    openGaussianBlurModal: adjustmentModalController.openGaussianBlurModal,
    openSharpenModal: adjustmentModalController.openSharpenModal,
    openColorBalanceModal: adjustmentModalController.openColorBalanceModal,
    openLUTModal: adjustmentModalController.openLUTModal,
    openGradientMapModal: adjustmentModalController.openGradientMapModal,
    openCurvesModal: adjustmentModalController.openCurvesModal,
    openLevelsModal: adjustmentModalController.openLevelsModal,
    openMotionBlurModal: adjustmentModalController.openMotionBlurModal,
    openAddNoiseModal: adjustmentModalController.openAddNoiseModal,
    openReduceNoiseModal: adjustmentModalController.openReduceNoiseModal,
    openWarpModal: distortModalController.openWarpModal,
    openLiquifyModal: distortModalController.openLiquifyModal,
    handleAddAdjustmentLayer,
    handleConvertShapeToPath,
    handleConvertPathToSelection,
    handleConvertSelectionToPath,
    handleApplyClippingPath,
    handleReleaseClippingPath,
    handleRemoveClippingPath,
    handleReleaseCompoundPath,
    handleSetPathSubPathOperation,
    handleConvertToSmartObject,
    handleRasterizeLayer: inspectorController.handleRasterizeLayer,
    executeAlignment,
    toggleAlignTarget: () => {
      alignTarget = alignTarget === "selection" ? "canvas" : "selection";
      byId<HTMLElement>("align-to-canvas-label").textContent = alignTarget === "canvas" ? "Align to Selection" : "Align to Canvas";
      showToast(`Align target: ${alignTarget}`);
    },
    toggleWindowPanel: (panel) => workspaceShellController.toggleWindowPanel(panel),
    togglePalette,
    beginRegionSnip: () => captureController.beginRegionSnip(),
    chooseWindowCapture: () => captureController.chooseWindowCapture(),
    captureFullscreen: () => captureController.captureFullscreen(),
    openManagePalettes: () => paletteController.openManageModal(),
    beginGlobalColourPick: () => captureController.beginGlobalColourPick(),
    clearRecent: documentWorkflowController.clearRecent,
    switchTool,
    openAiJobs: () => aiController.focusJobs(),
    openAiSettings: () => aiController.focusSettings(),
    openGeneralSettings: () => openSettingsModal("general-settings-modal"),
    openKeyboardShortcuts: () => openSettingsModal("keyboard-shortcuts-modal"),
    openExportSettings: () => openSettingsModal("export-settings-modal"),
    openCaptureSettings: () => openSettingsModal("capture-settings-modal"),
    openAutosaveSettings: () => openSettingsModal("autosave-settings-modal"),
    openDebugSettings: () => openSettingsModal("debug-settings-modal"),
    selectAiSubject: () => aiEditingController.selectSubject(),
    selectAiBackground: () => aiEditingController.selectBackground(),
    selectAiObjectByPrompt: () => aiEditingController.selectObjectByPrompt(),
    removeAiBackground: () => aiEditingController.removeBackground(),
    removeAiObject: () => aiEditingController.removeObject(),
    openAiAutoEnhanceModal: () => aiEditingController.openAutoEnhanceModal(),
    runAiUpscale: () => aiEditingController.upscaleActiveLayer(),
    openAiDenoiseModal: () => aiEditingController.openDenoiseModal(),
    runAiInpaint: () => aiEditingController.inpaintSelection(),
    runAiOutpaint: () => aiEditingController.outpaintCanvas(),
    openAiStyleTransferModal: () => aiEditingController.openStyleTransferModal(),
    openAiRestoreModal: () => aiEditingController.openRestoreModal(),
    runAiThumbnail: () => aiEditingController.generateThumbnail(),
    runAiFreeform: () => aiEditingController.freeformAi(),
    runAiAddShadow: () => aiEditingController.addShadow(),
    runAiRemoveShadow: () => aiEditingController.removeShadow(),
    runAiAddReflection: () => aiEditingController.addReflection(),
    runAiRemoveReflection: () => aiEditingController.removeReflection(),
    runAiCloneObject: () => aiEditingController.cloneObject(),
    runAiMoveObject: () => aiEditingController.moveObject(),
    runAiHealing: () => aiEditingController.aiHealing(),
    runAiRelight: () => aiEditingController.relight(),
    runAiReplaceRasterText: () => aiEditingController.replaceRasterText(),
    setTheme,
  }));
  applyKeybindings(settings.keybindings);
}

function bindDocumentActions() {
  byId<HTMLButtonElement>("empty-new-doc-btn").addEventListener("click", () => {
    void documentWorkflowController.createNewDocumentFlow();
  });
  byId<HTMLButtonElement>("empty-restore-docs-btn").addEventListener("click", () => {
    resetDocumentsToStarters();
    renderEditorState();
  });
  byId<HTMLButtonElement>("undo-btn").addEventListener("click", () => {
    void handleUndo();
  });
  byId<HTMLButtonElement>("redo-btn").addEventListener("click", () => {
    void handleRedo();
  });
  fileOpenInput.addEventListener("change", () => {
    const file = fileOpenInput.files?.[0];
    if (!file) return;
    void documentWorkflowController.loadImageFromFileInput(file);
    fileOpenInput.value = "";
  });
  byId<HTMLButtonElement>("add-layer-btn").addEventListener("click", () => {
    const doc = getActiveDocument();
    if (!doc) return;
    const layer = addLayer(doc);
    debugLog(`Added layer '${layer.name}' to '${doc.name}'`, "INFO");
    renderEditorState();
    goblinPersonalityController.signal({ type: "layer-created" });
  });
  byId<HTMLInputElement>("background-colour-input").addEventListener("input", (event) => {
    const doc = getActiveDocument();
    if (!doc || doc.layers.length === 0) {
      return;
    }
    const value = (event.currentTarget as HTMLInputElement).value;
    if (setBackgroundLayerColor(doc, value)) {
      debugLog(`Changed background colour to ${value} for '${doc.name}'`, "INFO");
      renderEditorState();
    } else {
      debugLog(`Failed to change background colour for '${doc.name}'`, "WARN");
    }
  });
}

async function init() {
  setupWindowControls();
  goblinPersonalityController.init();
  settings = await loadSettings();
  settings = {
    ...settings,
    leftPanelCollapsed: false,
    leftPanelWidth: Math.max(220, settings.leftPanelWidth),
  };
  applyTheme(settings.uiTheme);
  await configureDebugLogging(settings.debugLoggingEnabled);
  resetDocumentsToStarters();
  debugLog("Vision Goblin initialized", "INFO");
  window.addEventListener("error", (event) => {
    debugLog(`Unhandled error: ${event.message}`, "ERROR");
  });
  window.addEventListener("unhandledrejection", (event) => {
    debugLog(`Unhandled rejection: ${String(event.reason)}`, "ERROR");
  });

  registerEditorCommands();
  workspaceShellController.updateToolTooltips();
  workspaceShellController.bind();
  aiController.bind();
  aiEditingController.bind();
  canvasWorkspaceController.bindZoomControls();
  bindDocumentActions();
  editorInteractionController.bind();
  paletteController.bind();
  inspectorController.bind();
  textCanvasEditingController.bind();
  captureController.bindOverlay();
  canvasWorkspaceController.bindCanvasInteractions();
  await captureController.refreshGlobalShortcuts();

  workspaceShellController.syncFromSettings();
  aiController.render();
  await documentWorkflowController.checkCrashRecovery();
  documentWorkflowController.configureAutosaveTimer();

  window.addEventListener("beforeunload", () => {
    goblinPersonalityController.destroy();
    void documentWorkflowController.cleanShutdown();
  });
  currentWindow.onCloseRequested(async () => {
    goblinPersonalityController.destroy();
    await documentWorkflowController.cleanShutdown();
  });
}

aiController = createAiController({
  getSettings: () => settings,
  persistSettings,
  showToast,
  log: debugLog,
});

relightWorkflowController = createRelightWorkflowController({
  aiController,
  renderEditorState,
  showToast,
  log: debugLog,
  saveDebugImage: saveAiDebugImage,
  getPrimaryProviderIdForFamily: (family) => settings.ai.routing[family].primaryProviderId,
  getPreferredModelForFamily: (family) => settings.ai.routing[family].preferredModel.trim() || undefined,
});

aiEditingController = createAiEditingController({
  aiController,
  getActiveDocument,
  getActiveLayer,
  hasActiveTransform: () => !!transformController.getDraft(),
  commitActiveTransform: () => {
    if (transformController.getDraft()) {
      commitTransformDraft();
    }
  },
  renderCanvas,
  renderEditorState,
  showToast,
  log: debugLog,
  saveDebugImage: saveAiDebugImage,
  startAiMaskSession: (doc, config) => aiMaskSessionController.start(doc, config),
  startRelightSession: (doc) => relightSessionController.start(doc),
  relightWorkflowController,
  getPrimaryProviderIdForFamily: (family) => settings.ai.routing[family].primaryProviderId,
  getPreferredModelForFamily: (family) => settings.ai.routing[family].preferredModel.trim() || undefined,
});

goblinPersonalityController = createGoblinPersonalityController({
  subtitleElement: windowSubtitle,
  toastRoot: byId<HTMLElement>("goblin-toast"),
  canvasStage,
  editorCanvas,
  getActiveTool: () => settings.activeTool,
});

void init();
