import {
  clonePathData,
  createPathAnchor,
  createPathData,
  createSubPath,
  type PathData,
  type Point,
} from "./path";
import {
  getCubicSegmentBetweenAnchors,
  getNearestPointOnSubPath,
  splitCubicBezier,
} from "./pathGeometry";

export type PathPointKind = "anchor" | "in-handle" | "out-handle";

export interface PathPointRef {
  subPathIndex: number;
  anchorIndex: number;
  kind: PathPointKind;
}

export type AnchorPointRef = PathPointRef & { kind: "anchor" };
export type HandlePointRef = PathPointRef & { kind: "in-handle" | "out-handle" };

export type PathEditorHit =
  | {
      kind: "anchor";
      subPathIndex: number;
      anchorIndex: number;
      point: Point;
      canClose: boolean;
      distanceSquared: number;
    }
  | {
      kind: "in-handle" | "out-handle";
      subPathIndex: number;
      anchorIndex: number;
      point: Point;
      distanceSquared: number;
    }
  | {
      kind: "segment";
      subPathIndex: number;
      segmentIndex: number;
      point: Point;
      t: number;
      distanceSquared: number;
    };

export type PathEditorDrag =
  | {
      type: "anchor";
      layerId: string;
      ref: AnchorPointRef;
      startPoint: Point;
      pathSnapshot: PathData;
    }
  | {
      type: "handle";
      layerId: string;
      ref: HandlePointRef;
      startPoint: Point;
      pathSnapshot: PathData;
    }
  | {
      type: "create-anchor";
      layerId: string;
      ref: AnchorPointRef;
      startPoint: Point;
      pathSnapshot: PathData;
      previousAnchorIndex: number | null;
    };

export interface PathEditorSession {
  openPathLayerId: string | null;
  selectedPoint: PathPointRef | null;
  hoveredHit: PathEditorHit | null;
  drag: PathEditorDrag | null;
}

function distanceSquared(a: Point, b: Point) {
  return ((a.x - b.x) ** 2) + ((a.y - b.y) ** 2);
}

function normalizeHandle(anchor: Point, handle: Point | null): Point | null {
  if (!handle) {
    return null;
  }
  return distanceSquared(anchor, handle) <= 0.0001 ? null : handle;
}

function getAnchor(pathData: PathData, ref: PathPointRef) {
  return pathData.subPaths[ref.subPathIndex]?.anchors[ref.anchorIndex] ?? null;
}

function getOpenSubPathIndex(pathData: PathData) {
  for (let index = pathData.subPaths.length - 1; index >= 0; index -= 1) {
    if (!pathData.subPaths[index]?.closed) {
      return index;
    }
  }
  return null;
}

function createAnchorRef(subPathIndex: number, anchorIndex: number): AnchorPointRef {
  return { subPathIndex, anchorIndex, kind: "anchor" };
}

export function createPathEditorSession(): PathEditorSession {
  return {
    openPathLayerId: null,
    selectedPoint: null,
    hoveredHit: null,
    drag: null,
  };
}

export function clearPathEditorInteraction(session: PathEditorSession): PathEditorSession {
  return {
    ...session,
    hoveredHit: null,
    drag: null,
  };
}

export function appendAnchorToPath(pathData: PathData, point: Point) {
  const next = clonePathData(pathData);
  let subPathIndex = getOpenSubPathIndex(next);
  if (subPathIndex === null) {
    next.subPaths.push(createSubPath());
    subPathIndex = next.subPaths.length - 1;
  }
  const subPath = next.subPaths[subPathIndex]!;
  subPath.anchors.push(createPathAnchor(point));
  return {
    pathData: next,
    ref: createAnchorRef(subPathIndex, subPath.anchors.length - 1),
    previousAnchorIndex: subPath.anchors.length > 1 ? subPath.anchors.length - 2 : null,
  };
}

export function applyCreateAnchorDrag(
  pathData: PathData,
  ref: AnchorPointRef,
  startPoint: Point,
  currentPoint: Point,
  previousAnchorIndex: number | null,
) {
  const next = clonePathData(pathData);
  const subPath = next.subPaths[ref.subPathIndex];
  const anchor = subPath?.anchors[ref.anchorIndex];
  if (!subPath || !anchor) {
    return next;
  }
  const dx = currentPoint.x - startPoint.x;
  const dy = currentPoint.y - startPoint.y;
  anchor.inHandle = normalizeHandle(anchor.position, { x: anchor.position.x - dx, y: anchor.position.y - dy });
  anchor.outHandle = normalizeHandle(anchor.position, { x: anchor.position.x + dx, y: anchor.position.y + dy });
  anchor.handleMode = "mirrored";
  if (previousAnchorIndex !== null) {
    const previous = subPath.anchors[previousAnchorIndex];
    if (previous) {
      previous.outHandle = normalizeHandle(previous.position, { x: previous.position.x + dx, y: previous.position.y + dy });
    }
  }
  return next;
}

export function movePathPoint(pathData: PathData, drag: PathEditorDrag, currentPoint: Point) {
  const next = clonePathData(drag.pathSnapshot);
  const anchor = getAnchor(next, drag.ref);
  if (!anchor) {
    return next;
  }
  if (drag.type === "anchor") {
    const sourceAnchor = getAnchor(drag.pathSnapshot, drag.ref);
    if (!sourceAnchor) {
      return next;
    }
    const dx = currentPoint.x - drag.startPoint.x;
    const dy = currentPoint.y - drag.startPoint.y;
    anchor.position = { x: sourceAnchor.position.x + dx, y: sourceAnchor.position.y + dy };
    anchor.inHandle = sourceAnchor.inHandle ? { x: sourceAnchor.inHandle.x + dx, y: sourceAnchor.inHandle.y + dy } : null;
    anchor.outHandle = sourceAnchor.outHandle ? { x: sourceAnchor.outHandle.x + dx, y: sourceAnchor.outHandle.y + dy } : null;
    return next;
  }
  if (drag.type === "handle") {
    const sourceAnchor = getAnchor(drag.pathSnapshot, drag.ref);
    if (!sourceAnchor) {
      return next;
    }
    const sourceHandle = drag.ref.kind === "in-handle" ? sourceAnchor.inHandle : sourceAnchor.outHandle;
    if (!sourceHandle) {
      return next;
    }
    const handle = {
      x: sourceHandle.x + (currentPoint.x - drag.startPoint.x),
      y: sourceHandle.y + (currentPoint.y - drag.startPoint.y),
    };
    if (drag.ref.kind === "in-handle") {
      anchor.inHandle = normalizeHandle(anchor.position, handle);
    } else {
      anchor.outHandle = normalizeHandle(anchor.position, handle);
    }
    anchor.handleMode = "free";
    return next;
  }
  return applyCreateAnchorDrag(next, drag.ref, drag.startPoint, currentPoint, drag.previousAnchorIndex);
}

export function closeOpenPath(pathData: PathData) {
  const next = clonePathData(pathData);
  const subPathIndex = getOpenSubPathIndex(next);
  if (subPathIndex === null) {
    return next;
  }
  const subPath = next.subPaths[subPathIndex];
  if (subPath && subPath.anchors.length >= 2) {
    subPath.closed = true;
  }
  return next;
}

export function finalizeOpenPath(pathData: PathData) {
  const next = clonePathData(pathData);
  next.subPaths = next.subPaths.filter((subPath) => subPath.anchors.length >= 2);
  return next;
}

export function hasRenderablePath(pathData: PathData) {
  return pathData.subPaths.some((subPath) => subPath.anchors.length >= 2);
}

export function insertAnchorOnSegment(pathData: PathData, hit: Extract<PathEditorHit, { kind: "segment" }>) {
  const next = clonePathData(pathData);
  const subPath = next.subPaths[hit.subPathIndex];
  if (!subPath || subPath.anchors.length < 2) {
    return { pathData: next, ref: createAnchorRef(hit.subPathIndex, 0) };
  }
  const startAnchorIndex = hit.segmentIndex;
  const endAnchorIndex = hit.segmentIndex === subPath.anchors.length - 1 ? 0 : hit.segmentIndex + 1;
  const startAnchor = subPath.anchors[startAnchorIndex];
  const endAnchor = subPath.anchors[endAnchorIndex];
  if (!startAnchor || !endAnchor) {
    return { pathData: next, ref: createAnchorRef(hit.subPathIndex, 0) };
  }
  const [left, right] = splitCubicBezier(getCubicSegmentBetweenAnchors(startAnchor, endAnchor), hit.t);
  startAnchor.outHandle = normalizeHandle(startAnchor.position, left.control1);
  endAnchor.inHandle = normalizeHandle(endAnchor.position, right.control2);
  const insertedAnchor = createPathAnchor(left.end, {
    inHandle: normalizeHandle(left.end, left.control2),
    outHandle: normalizeHandle(left.end, right.control1),
    handleMode: "free",
  });
  const insertIndex = startAnchorIndex + 1;
  subPath.anchors.splice(insertIndex, 0, insertedAnchor);
  return {
    pathData: next,
    ref: createAnchorRef(hit.subPathIndex, insertIndex),
  };
}

export function deleteSelectedPathPoint(pathData: PathData, selectedPoint: PathPointRef | null) {
  if (!selectedPoint) {
    return { pathData: clonePathData(pathData), nextSelectedPoint: null as PathPointRef | null };
  }
  const next = clonePathData(pathData);
  const subPath = next.subPaths[selectedPoint.subPathIndex];
  const anchor = subPath?.anchors[selectedPoint.anchorIndex];
  if (!subPath || !anchor) {
    return { pathData: next, nextSelectedPoint: null as PathPointRef | null };
  }
  if (selectedPoint.kind === "in-handle") {
    anchor.inHandle = null;
    return { pathData: next, nextSelectedPoint: createAnchorRef(selectedPoint.subPathIndex, selectedPoint.anchorIndex) };
  }
  if (selectedPoint.kind === "out-handle") {
    anchor.outHandle = null;
    return { pathData: next, nextSelectedPoint: createAnchorRef(selectedPoint.subPathIndex, selectedPoint.anchorIndex) };
  }
  subPath.anchors.splice(selectedPoint.anchorIndex, 1);
  if (subPath.anchors.length < 2) {
    subPath.closed = false;
  }
  if (subPath.anchors.length === 0) {
    next.subPaths.splice(selectedPoint.subPathIndex, 1);
    return { pathData: next, nextSelectedPoint: null as PathPointRef | null };
  }
  const nextIndex = Math.max(0, Math.min(selectedPoint.anchorIndex, subPath.anchors.length - 1));
  return {
    pathData: next,
    nextSelectedPoint: createAnchorRef(selectedPoint.subPathIndex, nextIndex),
  };
}

export function beginPathPointDrag(layerId: string, pathData: PathData, hit: PathEditorHit, point: Point): PathEditorDrag | null {
  if (hit.kind === "segment") {
    return null;
  }
  return {
    type: hit.kind === "anchor" ? "anchor" : "handle",
    layerId,
    ref: hit.kind === "anchor"
      ? createAnchorRef(hit.subPathIndex, hit.anchorIndex)
      : { subPathIndex: hit.subPathIndex, anchorIndex: hit.anchorIndex, kind: hit.kind },
    startPoint: { ...point },
    pathSnapshot: clonePathData(pathData),
  } as PathEditorDrag;
}

export function beginCreateAnchorDrag(
  layerId: string,
  pathData: PathData,
  ref: AnchorPointRef,
  point: Point,
  previousAnchorIndex: number | null,
): PathEditorDrag {
  return {
    type: "create-anchor",
    layerId,
    ref,
    startPoint: { ...point },
    pathSnapshot: clonePathData(pathData),
    previousAnchorIndex,
  };
}

export function hitTestPathData(pathData: PathData, point: Point, scale: number): PathEditorHit | null {
  const handleRadius = Math.max(4, 8 / Math.max(scale, 0.001));
  const anchorRadius = Math.max(5, 10 / Math.max(scale, 0.001));
  const segmentRadius = Math.max(4, 8 / Math.max(scale, 0.001));
  let bestHandle: PathEditorHit | null = null;
  let bestAnchor: PathEditorHit | null = null;
  let bestSegment: PathEditorHit | null = null;

  pathData.subPaths.forEach((subPath, subPathIndex) => {
    subPath.anchors.forEach((anchor, anchorIndex) => {
      if (anchor.inHandle) {
        const nextDistance = distanceSquared(point, anchor.inHandle);
        if (nextDistance <= handleRadius * handleRadius && (!bestHandle || nextDistance < bestHandle.distanceSquared)) {
          bestHandle = { kind: "in-handle", subPathIndex, anchorIndex, point: anchor.inHandle, distanceSquared: nextDistance };
        }
      }
      if (anchor.outHandle) {
        const nextDistance = distanceSquared(point, anchor.outHandle);
        if (nextDistance <= handleRadius * handleRadius && (!bestHandle || nextDistance < bestHandle.distanceSquared)) {
          bestHandle = { kind: "out-handle", subPathIndex, anchorIndex, point: anchor.outHandle, distanceSquared: nextDistance };
        }
      }
      const nextDistance = distanceSquared(point, anchor.position);
      if (nextDistance <= anchorRadius * anchorRadius && (!bestAnchor || nextDistance < bestAnchor.distanceSquared)) {
        bestAnchor = {
          kind: "anchor",
          subPathIndex,
          anchorIndex,
          point: anchor.position,
          canClose: !subPath.closed && anchorIndex === 0 && subPath.anchors.length >= 2,
          distanceSquared: nextDistance,
        };
      }
    });
    const nearest = getNearestPointOnSubPath(subPath, point, 0.35);
    if (nearest && nearest.distance <= segmentRadius) {
      const nextDistance = nearest.distanceSquared;
      if (!bestSegment || nextDistance < bestSegment.distanceSquared) {
        bestSegment = {
          kind: "segment",
          subPathIndex,
          segmentIndex: nearest.segmentIndex,
          point: nearest.point,
          t: nearest.t,
          distanceSquared: nextDistance,
        };
      }
    }
  });

  return bestHandle ?? bestAnchor ?? bestSegment;
}

export function createEmptyPathData() {
  return createPathData();
}
