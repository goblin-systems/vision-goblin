import { describe, expect, it, vi } from "vitest";
import { buildEditorCommands, type RegisterEditorCommandsDeps } from "./registerEditorCommands";
import { getDefaultSettings } from "../settings";
import { makeNewDocument } from "../editor/actions/documentActions";
import { createPathAnchor, createPathData, createPoint, createSubPath } from "../editor/path";

function createDeps(overrides: Partial<RegisterEditorCommandsDeps> = {}): RegisterEditorCommandsDeps {
  const settings = getDefaultSettings();
  const doc = makeNewDocument("Doc", 100, 80, 100, "transparent");
  const getActiveDocument = overrides.getActiveDocument ?? (() => doc);

  return {
    getSettings: overrides.getSettings ?? (() => settings),
    getActiveDocument,
    getActiveLayer: overrides.getActiveLayer ?? ((activeDoc) => activeDoc.layers.find((layer) => layer.id === activeDoc.activeLayerId) ?? null),
    createNewDocumentFlow: overrides.createNewDocumentFlow ?? vi.fn(),
    handleOpenImage: overrides.handleOpenImage ?? vi.fn(),
    handleOpenProject: overrides.handleOpenProject ?? vi.fn(),
    duplicateActiveDocument: overrides.duplicateActiveDocument ?? vi.fn(),
    copyActiveDocumentToClipboard: overrides.copyActiveDocumentToClipboard ?? vi.fn(async () => true),
    tryPasteImageFromClipboard: overrides.tryPasteImageFromClipboard ?? vi.fn(async () => true),
    handleSaveProject: overrides.handleSaveProject ?? vi.fn(),
    handleExportImage: overrides.handleExportImage ?? vi.fn(),
    handleUndo: overrides.handleUndo ?? vi.fn(),
    handleRedo: overrides.handleRedo ?? vi.fn(),
    renameCanvas: overrides.renameCanvas ?? vi.fn(),
    openResizeCanvasModal: overrides.openResizeCanvasModal ?? vi.fn(),
    resetCanvasView: overrides.resetCanvasView ?? vi.fn(),
    toggleCanvasSetting: overrides.toggleCanvasSetting ?? vi.fn(),
    selectEntireCanvas: overrides.selectEntireCanvas ?? vi.fn(),
    clearSelection: overrides.clearSelection ?? vi.fn(),
    invertSelection: overrides.invertSelection ?? vi.fn(),
    deleteSelectedArea: overrides.deleteSelectedArea ?? vi.fn(),
    openColorRangeModal: overrides.openColorRangeModal ?? vi.fn(),
    openRefineEdgeModal: overrides.openRefineEdgeModal ?? vi.fn(),
    toggleQuickMask: overrides.toggleQuickMask ?? vi.fn(),
    openBrightnessContrastModal: overrides.openBrightnessContrastModal ?? vi.fn(),
    openHueSaturationModal: overrides.openHueSaturationModal ?? vi.fn(),
    openGaussianBlurModal: overrides.openGaussianBlurModal ?? vi.fn(),
    openSharpenModal: overrides.openSharpenModal ?? vi.fn(),
    openColorBalanceModal: overrides.openColorBalanceModal ?? vi.fn(),
    openLUTModal: overrides.openLUTModal ?? vi.fn(),
    openGradientMapModal: overrides.openGradientMapModal ?? vi.fn(),
    openCurvesModal: overrides.openCurvesModal ?? vi.fn(),
    openLevelsModal: overrides.openLevelsModal ?? vi.fn(),
    openMotionBlurModal: overrides.openMotionBlurModal ?? vi.fn(),
    openAddNoiseModal: overrides.openAddNoiseModal ?? vi.fn(),
    openReduceNoiseModal: overrides.openReduceNoiseModal ?? vi.fn(),
    openWarpModal: overrides.openWarpModal ?? vi.fn(),
    openLiquifyModal: overrides.openLiquifyModal ?? vi.fn(),
    handleAddAdjustmentLayer: overrides.handleAddAdjustmentLayer ?? vi.fn(),
    handleConvertShapeToPath: overrides.handleConvertShapeToPath ?? vi.fn(),
    handleConvertPathToSelection: overrides.handleConvertPathToSelection ?? vi.fn(),
    handleConvertSelectionToPath: overrides.handleConvertSelectionToPath ?? vi.fn(),
    handleApplyClippingPath: overrides.handleApplyClippingPath ?? vi.fn(),
    handleReleaseClippingPath: overrides.handleReleaseClippingPath ?? vi.fn(),
    handleRemoveClippingPath: overrides.handleRemoveClippingPath ?? vi.fn(),
    handleReleaseCompoundPath: overrides.handleReleaseCompoundPath ?? vi.fn(),
    handleSetPathSubPathOperation: overrides.handleSetPathSubPathOperation ?? vi.fn(),
    handleConvertToSmartObject: overrides.handleConvertToSmartObject ?? vi.fn(),
    handleRasterizeLayer: overrides.handleRasterizeLayer ?? vi.fn(),
    executeAlignment: overrides.executeAlignment ?? vi.fn(),
    toggleAlignTarget: overrides.toggleAlignTarget ?? vi.fn(),
    toggleWindowPanel: overrides.toggleWindowPanel ?? vi.fn(),
    togglePalette: overrides.togglePalette ?? vi.fn(),
    beginRegionSnip: overrides.beginRegionSnip ?? vi.fn(),
    chooseWindowCapture: overrides.chooseWindowCapture ?? vi.fn(),
    captureFullscreen: overrides.captureFullscreen ?? vi.fn(),
    openManagePalettes: overrides.openManagePalettes ?? vi.fn(),
    beginGlobalColourPick: overrides.beginGlobalColourPick ?? vi.fn(),
    clearRecent: overrides.clearRecent ?? vi.fn(),
    switchTool: overrides.switchTool ?? vi.fn(),
    openAiJobs: overrides.openAiJobs ?? vi.fn(),
    openAiProviderSettings: overrides.openAiProviderSettings ?? vi.fn(),
    openAiTaskRoutingSettings: overrides.openAiTaskRoutingSettings ?? vi.fn(),
    openGeneralSettings: overrides.openGeneralSettings ?? vi.fn(),
    openKeyboardShortcuts: overrides.openKeyboardShortcuts ?? vi.fn(),
    openExportSettings: overrides.openExportSettings ?? vi.fn(),
    openCaptureSettings: overrides.openCaptureSettings ?? vi.fn(),
    openAutosaveSettings: overrides.openAutosaveSettings ?? vi.fn(),
    openDebugSettings: overrides.openDebugSettings ?? vi.fn(),
    selectAiSubject: overrides.selectAiSubject ?? vi.fn(),
    selectAiBackground: overrides.selectAiBackground ?? vi.fn(),
    selectAiObjectByPrompt: overrides.selectAiObjectByPrompt ?? vi.fn(),
    removeAiBackground: overrides.removeAiBackground ?? vi.fn(),
    removeAiObject: overrides.removeAiObject ?? vi.fn(),
    openAiAutoEnhanceModal: overrides.openAiAutoEnhanceModal ?? vi.fn(),
    runAiUpscale: overrides.runAiUpscale ?? vi.fn(),
    openAiDenoiseModal: overrides.openAiDenoiseModal ?? vi.fn(),
    runAiInpaint: overrides.runAiInpaint ?? vi.fn(),
    runAiOutpaint: overrides.runAiOutpaint ?? vi.fn(),
    openAiStyleTransferModal: overrides.openAiStyleTransferModal ?? vi.fn(),
    openAiRestoreModal: overrides.openAiRestoreModal ?? vi.fn(),
    runAiThumbnail: overrides.runAiThumbnail ?? vi.fn(),
    runAiFreeform: overrides.runAiFreeform ?? vi.fn(),
    runAiDescribeImage: overrides.runAiDescribeImage ?? vi.fn(),
    runAiAddShadow: overrides.runAiAddShadow ?? vi.fn(),
    runAiRemoveShadow: overrides.runAiRemoveShadow ?? vi.fn(),
    runAiAddReflection: overrides.runAiAddReflection ?? vi.fn(),
    runAiRemoveReflection: overrides.runAiRemoveReflection ?? vi.fn(),
    runAiCloneObject: overrides.runAiCloneObject ?? vi.fn(),
    runAiMoveObject: overrides.runAiMoveObject ?? vi.fn(),
    runAiReplaceRasterText: overrides.runAiReplaceRasterText ?? vi.fn(),
    runAiHealing: overrides.runAiHealing ?? vi.fn(),
    runAiRelight: overrides.runAiRelight ?? vi.fn(),
    setTheme: overrides.setTheme ?? vi.fn(),
  };
}

describe("buildEditorCommands", () => {
  it("disables document commands when no document is active", () => {
    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => null }));
    const save = commands.find((command) => command.id === "save-project");
    const selectAll = commands.find((command) => command.id === "select-all");

    expect(save?.enabled()).toBe(false);
    expect(selectAll?.enabled()).toBe(false);
  });

  it("enables smart object conversion only for non-background raster layers", () => {
    const doc = makeNewDocument("Doc", 100, 80, 100, "transparent");
    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => doc }));
    const convert = commands.find((command) => command.id === "convert-to-smart-object");
    const activeLayer = doc.layers.find((layer) => layer.id === doc.activeLayerId)!;

    expect(convert?.enabled()).toBe(true);
    activeLayer.isBackground = true;
    expect(convert?.enabled()).toBe(false);
  });

  it("enables shape conversion only for active shape layers", () => {
    const doc = makeNewDocument("Doc", 100, 80, 100, "transparent");
    doc.layers.push({
      id: "shape-1",
      type: "shape",
      name: "Shape",
      canvas: document.createElement("canvas"),
      x: 0,
      y: 0,
      visible: true,
      opacity: 1,
      locked: false,
      shapeData: {
        kind: "rectangle",
        width: 20,
        height: 10,
        rotationDeg: 0,
        fillColor: "#ffffff",
        strokeColor: "#000000",
        strokeWidth: 1,
        cornerRadius: 0,
      },
    });
    doc.activeLayerId = "shape-1";

    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => doc }));
    const convert = commands.find((command) => command.id === "convert-shape-to-path");

    expect(convert?.enabled()).toBe(true);
    doc.activeLayerId = doc.layers[1]!.id;
    expect(convert?.enabled()).toBe(false);
  });

  it("enables path-selection interop commands for active path or selection state", () => {
    const doc = makeNewDocument("Doc", 100, 80, 100, "transparent");
    doc.layers.push({
      id: "path-1",
      type: "path",
      name: "Path",
      canvas: document.createElement("canvas"),
      x: 0,
      y: 0,
      visible: true,
      opacity: 1,
      locked: false,
      effects: [],
      pathData: {
        path: createPathData([
          createSubPath([
            createPathAnchor(createPoint(0, 0)),
            createPathAnchor(createPoint(10, 0)),
            createPathAnchor(createPoint(10, 10)),
          ], true),
        ]),
        fill: { color: "#fff" },
        stroke: null,
        textOnPath: null,
      },
    });
    doc.activeLayerId = "path-1";
    doc.selectionMask = document.createElement("canvas");
    doc.selectionMask.width = 10;
    doc.selectionMask.height = 10;
    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => doc }));

    expect(commands.find((command) => command.id === "path-to-selection")?.enabled()).toBe(true);
    expect(commands.find((command) => command.id === "selection-to-path")?.enabled()).toBe(true);
  });

  it("enables clipping path commands for valid selection and clipped layers", () => {
    const doc = makeNewDocument("Doc", 100, 80, 100, "transparent");
    const pathLayer = {
      id: "path-1",
      type: "path" as const,
      name: "Path",
      canvas: document.createElement("canvas"),
      x: 0,
      y: 0,
      visible: true,
      opacity: 1,
      locked: false,
      effects: [],
      pathData: {
        path: createPathData([
          createSubPath([
            createPathAnchor(createPoint(0, 0)),
            createPathAnchor(createPoint(10, 0)),
            createPathAnchor(createPoint(10, 10)),
          ], true),
        ]),
        fill: { color: "#fff" },
        stroke: null,
        textOnPath: null,
      },
    };
    const targetLayer = doc.layers[1]!;
    doc.layers.push(pathLayer);
    doc.activeLayerId = targetLayer.id;
    doc.selectedLayerIds = [targetLayer.id, pathLayer.id];

    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => doc }));

    expect(commands.find((command) => command.id === "apply-clipping-path")?.enabled()).toBe(true);
    targetLayer.clippingPath = createPathData();
    expect(commands.find((command) => command.id === "release-clipping-path")?.enabled()).toBe(true);
    expect(commands.find((command) => command.id === "remove-clipping-path")?.enabled()).toBe(true);
  });

  it("includes tool commands with shortcuts from settings", () => {
    const settings = getDefaultSettings();
    settings.keybindings["tool-fill"] = "F";
    const commands = buildEditorCommands(createDeps({ getSettings: () => settings }));
    const fill = commands.find((command) => command.id === "tool-fill");

    expect(fill?.shortcut).toBe("F");
    expect(fill?.label).toBe("Fill");
    expect(fill?.category).toBe("tool");
  });

  it("registers copy image with the default shortcut", () => {
    const settings = getDefaultSettings();
    const commands = buildEditorCommands(createDeps({ getSettings: () => settings }));
    const copy = commands.find((command) => command.id === "copy-image");

    expect(copy?.shortcut).toBe("Ctrl+C");
    expect(copy?.enabled()).toBe(true);
  });

  it("disables copy image when no document is active", () => {
    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => null }));

    expect(commands.find((command) => command.id === "copy-image")?.enabled()).toBe(false);
  });

  it("executes the copy image controller action", async () => {
    const copyActiveDocumentToClipboard = vi.fn(async () => true);
    const commands = buildEditorCommands(createDeps({ copyActiveDocumentToClipboard }));
    const command = commands.find((entry) => entry.id === "copy-image");

    await command?.execute();

    expect(copyActiveDocumentToClipboard).toHaveBeenCalledTimes(1);
  });

  it("registers the gradient tool command with its shortcut", () => {
    const settings = getDefaultSettings();
    const commands = buildEditorCommands(createDeps({ getSettings: () => settings }));
    const gradient = commands.find((command) => command.id === "tool-gradient");

    expect(gradient?.shortcut).toBe("G");
    expect(gradient?.label).toBe("Gradient");
  });

  it("registers the pen tool command with its shortcut", () => {
    const settings = getDefaultSettings();
    const commands = buildEditorCommands(createDeps({ getSettings: () => settings }));
    const pen = commands.find((command) => command.id === "tool-pen");

    expect(pen?.shortcut).toBe("N");
    expect(pen?.label).toBe("Pen");
  });

  it("registers AI window commands", () => {
    const openAiProviderSettings = vi.fn();
    const openAiTaskRoutingSettings = vi.fn();
    const commands = buildEditorCommands(createDeps({ openAiProviderSettings, openAiTaskRoutingSettings }));

    expect(commands.find((command) => command.id === "open-ai-jobs")?.enabled()).toBe(true);
    expect(commands.find((command) => command.id === "open-ai-provider-openai")?.enabled()).toBe(true);
    expect(commands.find((command) => command.id === "open-ai-provider-gemini")?.enabled()).toBe(true);
    expect(commands.find((command) => command.id === "open-ai-provider-local-ai")?.enabled()).toBe(true);
    expect(commands.find((command) => command.id === "open-ai-task-routing")?.enabled()).toBe(true);
    commands.find((command) => command.id === "open-ai-provider-local-ai")?.execute();
    commands.find((command) => command.id === "open-ai-task-routing")?.execute();
    expect(openAiProviderSettings).toHaveBeenCalledWith("local-ai");
    expect(openAiTaskRoutingSettings).toHaveBeenCalled();
    expect(commands.find((command) => command.id === "ai-auto-enhance")?.enabled()).toBe(true);
  });

  it("enables AI shadow whenever a document is open", () => {
    const doc = makeNewDocument("Doc", 100, 80, 100, "transparent");
    doc.selectionRect = null;
    doc.selectionMask = null;
    doc.selectionPath = null;

    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => doc }));

    expect(commands.find((command) => command.id === "ai-add-shadow")?.enabled()).toBe(true);
  });

  it("disables AI shadow when no document is open", () => {
    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => null }));

    expect(commands.find((command) => command.id === "ai-add-shadow")?.enabled()).toBe(false);
    expect(commands.find((command) => command.id === "ai-remove-shadow")?.enabled()).toBe(false);
    expect(commands.find((command) => command.id === "ai-add-reflection")?.enabled()).toBe(false);
    expect(commands.find((command) => command.id === "ai-remove-reflection")?.enabled()).toBe(false);
  });

  it("enables AI add reflection whenever a document is open and executes the controller action", () => {
    const runAiAddReflection = vi.fn();
    const commands = buildEditorCommands(createDeps({ runAiAddReflection }));
    const command = commands.find((entry) => entry.id === "ai-add-reflection");

    expect(command?.enabled()).toBe(true);

    command?.execute();

    expect(runAiAddReflection).toHaveBeenCalledTimes(1);
  });

  it("enables AI remove reflection whenever a document is open and executes the controller action", () => {
    const runAiRemoveReflection = vi.fn();
    const commands = buildEditorCommands(createDeps({ runAiRemoveReflection }));
    const command = commands.find((entry) => entry.id === "ai-remove-reflection");

    expect(command?.enabled()).toBe(true);

    command?.execute();

    expect(runAiRemoveReflection).toHaveBeenCalledTimes(1);
  });

  it("enables AI remove shadow whenever a document is open and executes the controller action", () => {
    const runAiRemoveShadow = vi.fn();
    const commands = buildEditorCommands(createDeps({ runAiRemoveShadow }));
    const command = commands.find((entry) => entry.id === "ai-remove-shadow");

    expect(command?.enabled()).toBe(true);

    command?.execute();

    expect(runAiRemoveShadow).toHaveBeenCalledTimes(1);
  });

  it("enables AI move object whenever a document is open and executes the controller action", () => {
    const runAiMoveObject = vi.fn();
    const commands = buildEditorCommands(createDeps({ runAiMoveObject }));
    const command = commands.find((entry) => entry.id === "ai-move-object");

    expect(command?.enabled()).toBe(true);

    command?.execute();

    expect(runAiMoveObject).toHaveBeenCalledTimes(1);
  });

  it("enables AI clone object whenever a document is open and executes the controller action", () => {
    const runAiCloneObject = vi.fn();
    const commands = buildEditorCommands(createDeps({ runAiCloneObject }));
    const command = commands.find((entry) => entry.id === "ai-clone-object");

    expect(command?.enabled()).toBe(true);

    command?.execute();

    expect(runAiCloneObject).toHaveBeenCalledTimes(1);
  });

  it("enables AI replace raster text when a document exists and executes the controller action", () => {
    const runAiReplaceRasterText = vi.fn();
    const doc = makeNewDocument("Doc", 100, 80, 100, "transparent");
    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => doc, runAiReplaceRasterText }));
    const command = commands.find((entry) => entry.id === "ai-replace-raster-text");

    expect(command?.enabled()).toBe(true);

    command?.execute();

    expect(runAiReplaceRasterText).toHaveBeenCalledTimes(1);
  });

  it("enables AI healing when a document exists and executes the controller action", () => {
    const runAiHealing = vi.fn();
    const doc = makeNewDocument("Doc", 100, 80, 100, "transparent");
    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => doc, runAiHealing }));
    const command = commands.find((entry) => entry.id === "ai-healing");

    expect(command?.enabled()).toBe(true);

    command?.execute();

    expect(runAiHealing).toHaveBeenCalledTimes(1);
  });

  it("enables AI relight when a document exists and executes the controller action", () => {
    const runAiRelight = vi.fn();
    const commands = buildEditorCommands(createDeps({ runAiRelight }));
    const command = commands.find((entry) => entry.id === "ai-relight");

    expect(command?.enabled()).toBe(true);
    command?.execute();

    expect(runAiRelight).toHaveBeenCalledTimes(1);
  });

  it("enables AI inpaint when a document exists without selection and executes the controller action", () => {
    const runAiInpaint = vi.fn();
    const doc = makeNewDocument("Doc", 100, 80, 100, "transparent");
    doc.selectionMask = null;
    doc.selectionRect = null;
    doc.selectionPath = null;
    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => doc, runAiInpaint }));
    const command = commands.find((entry) => entry.id === "ai-inpaint");

    expect(command?.enabled()).toBe(true);

    command?.execute();

    expect(runAiInpaint).toHaveBeenCalledTimes(1);
  });

  it("disables AI inpaint when no document is open", () => {
    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => null }));

    expect(commands.find((command) => command.id === "ai-inpaint")?.enabled()).toBe(false);
  });

  it("wires AI describe image and requires a document", () => {
    const runAiDescribeImage = vi.fn();
    const enabled = buildEditorCommands(createDeps({ runAiDescribeImage }))
      .find((command) => command.id === "ai-describe-image")!;
    enabled.execute();
    expect(enabled.label).toBe("AI: Describe Image");
    expect(runAiDescribeImage).toHaveBeenCalledOnce();

    const disabled = buildEditorCommands(createDeps({ getActiveDocument: () => null }))
      .find((command) => command.id === "ai-describe-image")!;
    expect(disabled.enabled()).toBe(false);
  });

  it("enables AI replace raster text when a document exists without selection", () => {
    const runAiReplaceRasterText = vi.fn();
    const doc = makeNewDocument("Doc", 100, 80, 100, "transparent");
    const commands = buildEditorCommands(createDeps({ getActiveDocument: () => doc, runAiReplaceRasterText }));
    const command = commands.find((entry) => entry.id === "ai-replace-raster-text");

    expect(doc.selectionMask).toBeFalsy();
    expect(command?.enabled()).toBe(true);
  });

  it("assigns ai category to all AI commands", () => {
    const commands = buildEditorCommands(createDeps());
    const aiCommands = commands.filter((c) => c.id.startsWith("ai-") || c.id.startsWith("open-ai-"));
    expect(aiCommands.length).toBe(29);
    for (const cmd of aiCommands) {
      expect(cmd.category).toBe("ai");
    }
  });

  it("uses 'AI: ' prefix for all AI command labels", () => {
    const commands = buildEditorCommands(createDeps());
    const aiCommands = commands.filter((c) => c.category === "ai");
    for (const cmd of aiCommands) {
      expect(cmd.label.startsWith("AI: ")).toBe(true);
    }
  });
});
