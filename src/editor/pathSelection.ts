import { createPathAnchor, createPathData, createSubPath, type PathData, type SubPathOperation } from "./path";
import { maskBoundingRect, resolveEffectiveSelectionMask, simplifyPath, traceMaskContours } from "./selection";
import type { DocumentState, PathLayer } from "./types";
import { rasterizeCompoundPathToMask } from "./pathComposition";

function createMaskCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function polygonArea(points: Array<{ x: number; y: number }>) {
  let area = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index]!;
    const next = points[(index + 1) % points.length]!;
    area += (current.x * next.y) - (next.x * current.y);
  }
  return area / 2;
}

function polygonCentroid(points: Array<{ x: number; y: number }>) {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  return {
    x: x / Math.max(1, points.length),
    y: y / Math.max(1, points.length),
  };
}

export function rasterizePathLayerToSelectionMask(doc: Pick<DocumentState, "width" | "height">, layer: PathLayer) {
  const mask = createMaskCanvas(doc.width, doc.height);
  rasterizeCompoundPathToMask(mask, layer.pathData.path);
  return maskBoundingRect(mask) ? mask : null;
}

export function createPathDataFromSelectionMask(mask: HTMLCanvasElement): PathData | null {
  const contours = traceMaskContours(mask)
    .map((contour) => simplifyPath(contour, 1))
    .filter((contour) => contour.length >= 3)
    .map((contour) => ({
      contour,
      area: polygonArea(contour),
      centroid: polygonCentroid(contour),
    }))
    .sort((left, right) => Math.abs(right.area) - Math.abs(left.area));

  if (contours.length === 0) {
    return null;
  }

  const subPaths = contours.map(({ contour, area }) => {
    const operation: SubPathOperation = area >= 0 ? "add" : "subtract";
    return createSubPath(contour.map((point) => createPathAnchor({ x: point.x, y: point.y })), true, operation);
  });

  return createPathData(subPaths, "nonzero");
}

export function createPathDataFromEffectiveSelection(doc: Pick<DocumentState, "width" | "height" | "selectionRect" | "selectionShape" | "selectionPath" | "selectionMask" | "selectionInverted">) {
  const mask = resolveEffectiveSelectionMask(doc);
  if (!mask) {
    return null;
  }
  return createPathDataFromSelectionMask(mask);
}
