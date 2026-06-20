import { describe, expect, it, vi } from "vitest";
import { defaultPolygonRotation, isAxisAlignedRectMarquee, traceMarqueeShape } from "./selection";
import { createPathAnchor, createPathData, createPoint, createSubPath } from "./path";
import { rasterizePathLayerToSelectionMask, createPathDataFromEffectiveSelection } from "./pathSelection";
import { createPathLayer } from "./documents";
import { installPixelCanvasMock, readPixel, setPixel } from "../test/pixelCanvasMock";

describe("selection marquee geometry", () => {
  it("treats the four-sided marquee as an axis-aligned rectangle", () => {
    expect(isAxisAlignedRectMarquee(4)).toBe(true);
    expect(isAxisAlignedRectMarquee(3)).toBe(false);
    expect(isAxisAlignedRectMarquee(11)).toBe(false);
  });

  it("draws the four-sided marquee with rect geometry instead of a rotated polygon", () => {
    const ctx = {
      beginPath: vi.fn(),
      rect: vi.fn(),
      ellipse: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    traceMarqueeShape(ctx, 25, 35, 15, 10, 4, defaultPolygonRotation(4), false);

    expect(ctx.beginPath).toHaveBeenCalledTimes(1);
    expect(ctx.rect).toHaveBeenCalledWith(10, 25, 30, 20);
    expect(ctx.moveTo).not.toHaveBeenCalled();
    expect(ctx.lineTo).not.toHaveBeenCalled();
    expect(ctx.closePath).not.toHaveBeenCalled();
  });

  it("can still trace a four-sided marquee as a rotated polygon when requested", () => {
    const ctx = {
      beginPath: vi.fn(),
      rect: vi.fn(),
      ellipse: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    traceMarqueeShape(ctx, 25, 35, 15, 15, 4, Math.PI / 4, true, false);

    expect(ctx.rect).not.toHaveBeenCalled();
    expect(ctx.moveTo).toHaveBeenCalledTimes(1);
    expect(ctx.lineTo).toHaveBeenCalledTimes(3);
    expect(ctx.closePath).toHaveBeenCalledTimes(1);
  });

  it("still traces non-rectangular polygons with polygon vertices", () => {
    const ctx = {
      beginPath: vi.fn(),
      rect: vi.fn(),
      ellipse: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      closePath: vi.fn(),
    } as unknown as CanvasRenderingContext2D;

    traceMarqueeShape(ctx, 25, 35, 15, 10, 5, defaultPolygonRotation(5), false);

    expect(ctx.rect).not.toHaveBeenCalled();
    expect(ctx.moveTo).toHaveBeenCalledTimes(1);
    expect(ctx.lineTo).toHaveBeenCalledTimes(4);
    expect(ctx.closePath).toHaveBeenCalledTimes(1);
  });

  it("converts a compound path layer into a selection mask with holes", () => {
    installPixelCanvasMock();
    const layer = createPathLayer("Compound", createPathData([
      createSubPath([
        createPathAnchor(createPoint(2, 2)),
        createPathAnchor(createPoint(18, 2)),
        createPathAnchor(createPoint(18, 18)),
        createPathAnchor(createPoint(2, 18)),
      ], true, "add"),
      createSubPath([
        createPathAnchor(createPoint(6, 6)),
        createPathAnchor(createPoint(14, 6)),
        createPathAnchor(createPoint(14, 14)),
        createPathAnchor(createPoint(6, 14)),
      ], true, "subtract"),
    ]), { fill: { color: "#fff" } });

    const mask = rasterizePathLayerToSelectionMask({ width: 24, height: 24 }, layer);

    expect(mask).not.toBeNull();
    expect(readPixel(mask!, 3, 3).a).toBeGreaterThan(0);
    expect(readPixel(mask!, 10, 10).a).toBe(0);
  });

  it("converts the effective selection mask into path data with add and subtract subpaths", () => {
    installPixelCanvasMock();
    const selectionMask = document.createElement("canvas");
    selectionMask.width = 20;
    selectionMask.height = 20;
    for (let y = 2; y <= 17; y += 1) {
      for (let x = 2; x <= 17; x += 1) {
        setPixel(selectionMask, x, y, { r: 255, g: 255, b: 255, a: 255 });
      }
    }
    for (let y = 7; y <= 12; y += 1) {
      for (let x = 7; x <= 12; x += 1) {
        setPixel(selectionMask, x, y, { r: 0, g: 0, b: 0, a: 0 });
      }
    }

    const path = createPathDataFromEffectiveSelection({
      width: 20,
      height: 20,
      selectionRect: { x: 2, y: 2, width: 16, height: 16 },
      selectionShape: "rect",
      selectionPath: null,
      selectionMask,
      selectionInverted: false,
    });

    expect(path).not.toBeNull();
    expect(path?.subPaths.some((subPath) => subPath.operation === "add")).toBe(true);
    expect(path?.subPaths.some((subPath) => subPath.operation === "subtract")).toBe(true);
  });
});
