import { describe, expect, it } from "vitest";
import {
  appendAnchorToPath,
  applyCreateAnchorDrag,
  closeOpenPath,
  createEmptyPathData,
  deleteSelectedPathPoint,
  hitTestPathData,
  insertAnchorOnSegment,
  movePathPoint,
  beginPathPointDrag,
} from "./pathEditor";

describe("pathEditor", () => {
  it("creates curved segments by dragging a new anchor", () => {
    let path = createEmptyPathData();
    const first = appendAnchorToPath(path, { x: 20, y: 20 });
    path = first.pathData;

    const second = appendAnchorToPath(path, { x: 80, y: 20 });
    const curved = applyCreateAnchorDrag(second.pathData, second.ref, { x: 80, y: 20 }, { x: 100, y: 40 }, second.previousAnchorIndex);

    expect(curved.subPaths[0]?.anchors[0]?.outHandle).toEqual({ x: 40, y: 40 });
    expect(curved.subPaths[0]?.anchors[1]?.inHandle).toEqual({ x: 60, y: 0 });
    expect(curved.subPaths[0]?.anchors[1]?.outHandle).toEqual({ x: 100, y: 40 });
  });

  it("inserts an anchor on an existing segment", () => {
    let path = createEmptyPathData();
    path = appendAnchorToPath(path, { x: 0, y: 0 }).pathData;
    path = appendAnchorToPath(path, { x: 100, y: 0 }).pathData;

    const hit = hitTestPathData(path, { x: 50, y: 0 }, 1);
    expect(hit?.kind).toBe("segment");
    if (!hit || hit.kind !== "segment") {
      return;
    }

    const inserted = insertAnchorOnSegment(path, hit);

    expect(inserted.pathData.subPaths[0]?.anchors).toHaveLength(3);
    expect(inserted.pathData.subPaths[0]?.anchors[1]?.position.x).toBeCloseTo(50, 3);
  });

  it("moves anchors and handles from a frozen snapshot", () => {
    let path = createEmptyPathData();
    path = appendAnchorToPath(path, { x: 20, y: 20 }).pathData;
    const second = appendAnchorToPath(path, { x: 80, y: 20 });
    path = applyCreateAnchorDrag(second.pathData, second.ref, { x: 80, y: 20 }, { x: 100, y: 40 }, second.previousAnchorIndex);

    const anchorHit = hitTestPathData(path, { x: 80, y: 20 }, 1);
    expect(anchorHit?.kind).toBe("anchor");
    if (!anchorHit || anchorHit.kind !== "anchor") {
      return;
    }
    const anchorDrag = beginPathPointDrag("layer-1", path, anchorHit, { x: 80, y: 20 });
    expect(anchorDrag?.type).toBe("anchor");
    if (!anchorDrag) {
      return;
    }
    const movedAnchorPath = movePathPoint(path, anchorDrag, { x: 90, y: 35 });
    expect(movedAnchorPath.subPaths[0]?.anchors[1]?.position).toEqual({ x: 90, y: 35 });

    const handleHit = hitTestPathData(path, { x: 100, y: 40 }, 1);
    expect(handleHit?.kind).toBe("out-handle");
    if (!handleHit || handleHit.kind !== "out-handle") {
      return;
    }
    const handleDrag = beginPathPointDrag("layer-1", path, handleHit, { x: 100, y: 40 });
    expect(handleDrag?.type).toBe("handle");
    if (!handleDrag) {
      return;
    }
    const movedHandlePath = movePathPoint(path, handleDrag, { x: 110, y: 50 });
    expect(movedHandlePath.subPaths[0]?.anchors[1]?.outHandle).toEqual({ x: 110, y: 50 });
  });

  it("removes anchors and clears dangling open paths on finalize", () => {
    let path = createEmptyPathData();
    const first = appendAnchorToPath(path, { x: 20, y: 20 });
    path = first.pathData;
    const result = deleteSelectedPathPoint(path, first.ref);

    expect(result.pathData.subPaths).toHaveLength(0);
    expect(closeOpenPath(createEmptyPathData()).subPaths).toHaveLength(0);
  });
});
