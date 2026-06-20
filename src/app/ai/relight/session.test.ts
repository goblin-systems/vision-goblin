import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeNewDocument } from "../../../editor/actions/documentActions";
import { createRelightSessionController } from "./session";
import { installPixelCanvasMock, setPixel } from "../../../test/pixelCanvasMock";

describe("relight session controller", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    installPixelCanvasMock();
    document.body.innerHTML = "";
    const mount = document.createElement("div");
    mount.hidden = true;
    document.body.appendChild(mount);
  });

  it("starts with a mask paint target and one light", async () => {
    const doc = makeNewDocument("Doc", 200, 120, 100, "transparent");
    const controller = createRelightSessionController({
      mountRoot: document.body.firstElementChild as HTMLElement,
      getActiveTool: () => "brush",
      setActiveTool: vi.fn(),
      setSelectionMode: vi.fn(),
      getSelectionMode: () => "replace",
      renderCanvas: vi.fn(),
      renderEditorState: vi.fn(),
      showToast: vi.fn(),
    });

    void controller.start(doc);

    expect(controller.isActive()).toBe(true);
    expect(controller.getMaskPaintTarget()?.canvas.width).toBe(200);
    expect(controller.getMaskOverlays()).toEqual([
      expect.objectContaining({
        canvas: controller.getMaskPaintTarget()?.canvas,
        active: true,
      }),
    ]);
    expect(controller.getOverlayState()?.lights).toHaveLength(1);
  });

  it("supports selecting and dragging a light handle", async () => {
    const doc = makeNewDocument("Doc", 200, 120, 100, "transparent");
    const renderCanvas = vi.fn();
    const controller = createRelightSessionController({
      mountRoot: document.body.firstElementChild as HTMLElement,
      getActiveTool: () => "brush",
      setActiveTool: vi.fn(),
      setSelectionMode: vi.fn(),
      getSelectionMode: () => "replace",
      renderCanvas,
      renderEditorState: vi.fn(),
      showToast: vi.fn(),
    });

    void controller.start(doc);
    const light = controller.getOverlayState()!.lights[0]!;
    const hit = controller.hitTestLight(light.x, light.y, 1);
    expect(hit).toMatchObject({ lightId: light.id, handle: "position" });

    expect(controller.beginLightDrag(light.id, "position")).toBe(true);
    expect(controller.updateLightDrag(30, 44)).toBe(true);
    controller.endLightDrag();

    expect(controller.getOverlayState()!.lights[0]).toMatchObject({ x: 30, y: 44, selected: true });
    expect(renderCanvas).toHaveBeenCalled();
  });

  it("allows completion without a painted mask and uses apply-first copy", async () => {
    const doc = makeNewDocument("Doc", 200, 120, 100, "transparent");
    const showToast = vi.fn();
    const controller = createRelightSessionController({
      mountRoot: document.body.firstElementChild as HTMLElement,
      getActiveTool: () => "brush",
      setActiveTool: vi.fn(),
      setSelectionMode: vi.fn(),
      getSelectionMode: () => "replace",
      renderCanvas: vi.fn(),
      renderEditorState: vi.fn(),
      showToast,
    });

    const promise = controller.start(doc);
    const panel = document.querySelector<HTMLElement>("[data-relight-session]")!;

    expect(panel.textContent).toContain("Paint an optional target mask");
    expect(panel.textContent).toContain("Leave it blank to relight the full target");
    expect(panel.querySelector<HTMLButtonElement>("[data-relight-complete]")?.textContent).toContain("Apply Relight");

    panel.querySelector<HTMLButtonElement>("[data-relight-complete]")?.click();

    await expect(promise).resolves.toMatchObject({
      inputScope: "selected-layers",
      prompt: "Relight the scene with believable highlights and shadows.",
    });
    expect(showToast).toHaveBeenCalledWith("Paint an optional relight target, then place and adjust at least one light.", "info");
  });

  it("returns prompt, scope, mask, and lights on completion", async () => {
    const doc = makeNewDocument("Doc", 200, 120, 100, "transparent");
    const controller = createRelightSessionController({
      mountRoot: document.body.firstElementChild as HTMLElement,
      getActiveTool: () => "brush",
      setActiveTool: vi.fn(),
      setSelectionMode: vi.fn(),
      getSelectionMode: () => "replace",
      renderCanvas: vi.fn(),
      renderEditorState: vi.fn(),
      showToast: vi.fn(),
    });

    const promise = controller.start(doc);
    const target = controller.getMaskPaintTarget()!;
    setPixel(target.canvas, 20, 20, { r: 255, g: 255, b: 255, a: 255 });
    const panel = document.querySelector<HTMLElement>("[data-relight-session]")!;
    const prompt = panel.querySelector<HTMLTextAreaElement>("[data-relight-prompt]")!;
    prompt.value = "Add a moody side light.";
    prompt.dispatchEvent(new Event("input"));
    const scope = panel.querySelector<HTMLSelectElement>("[data-relight-input-scope]")!;
    scope.value = "selected-layers";
    scope.dispatchEvent(new Event("change"));

    panel.querySelector<HTMLButtonElement>("[data-relight-complete]")?.click();
    await expect(promise).resolves.toMatchObject({
      prompt: "Add a moody side light.",
      inputScope: "selected-layers",
    });
  });
});
