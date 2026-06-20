import { createPathAnchor, createPathData, createSubPath, type PathData, type Point } from "./path";
import type { ShapeLayer } from "./types";

const ELLIPSE_KAPPA = 0.5522847498307936;

function rotatePoint(point: Point, center: Point, angleRad: number): Point {
  if (Math.abs(angleRad) <= 1e-9) {
    return { x: point.x, y: point.y };
  }
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return {
    x: center.x + (dx * cos) - (dy * sin),
    y: center.y + (dx * sin) + (dy * cos),
  };
}

function shapePadding(layer: ShapeLayer) {
  return Math.ceil(Math.max(layer.shapeData.strokeWidth, layer.shapeData.kind === "line" ? 2 : 0) + 2);
}

function transformLocalPoint(layer: ShapeLayer, point: Point): Point {
  const padding = shapePadding(layer);
  const baseWidth = Math.max(1, Math.ceil(layer.shapeData.width + padding * 2));
  const baseHeight = Math.max(1, Math.ceil(layer.shapeData.height + padding * 2));
  const center = { x: baseWidth / 2, y: baseHeight / 2 };
  const rotated = rotatePoint(point, center, (layer.shapeData.rotationDeg * Math.PI) / 180);
  return {
    x: rotated.x + layer.x,
    y: rotated.y + layer.y,
  };
}

function transformLayerPoint(layer: ShapeLayer, point: Point | null): Point | null {
  return point ? transformLocalPoint(layer, point) : null;
}

function createRectanglePathData(layer: ShapeLayer): PathData {
  const padding = shapePadding(layer);
  const x = padding;
  const y = padding;
  const width = Math.max(1, layer.shapeData.width);
  const height = Math.max(1, layer.shapeData.height);
  const radius = Math.max(0, Math.min(layer.shapeData.cornerRadius, width / 2, height / 2));
  const handleLength = radius * ELLIPSE_KAPPA;

  const anchors = radius <= 0
    ? [
      createPathAnchor(transformLocalPoint(layer, { x, y })),
      createPathAnchor(transformLocalPoint(layer, { x: x + width, y })),
      createPathAnchor(transformLocalPoint(layer, { x: x + width, y: y + height })),
      createPathAnchor(transformLocalPoint(layer, { x, y: y + height })),
    ]
    : [
      createPathAnchor(transformLocalPoint(layer, { x: x + radius, y }), {
        inHandle: transformLayerPoint(layer, { x, y: y + radius - handleLength }),
      }),
      createPathAnchor(transformLocalPoint(layer, { x: x + width - radius, y }), {
        outHandle: transformLayerPoint(layer, { x: x + width - radius + handleLength, y }),
      }),
      createPathAnchor(transformLocalPoint(layer, { x: x + width, y: y + radius }), {
        inHandle: transformLayerPoint(layer, { x: x + width, y: y + radius - handleLength }),
      }),
      createPathAnchor(transformLocalPoint(layer, { x: x + width, y: y + height - radius }), {
        outHandle: transformLayerPoint(layer, { x: x + width, y: y + height - radius + handleLength }),
      }),
      createPathAnchor(transformLocalPoint(layer, { x: x + width - radius, y: y + height }), {
        inHandle: transformLayerPoint(layer, { x: x + width - radius + handleLength, y: y + height }),
      }),
      createPathAnchor(transformLocalPoint(layer, { x: x + radius, y: y + height }), {
        outHandle: transformLayerPoint(layer, { x: x + radius - handleLength, y: y + height }),
      }),
      createPathAnchor(transformLocalPoint(layer, { x, y: y + height - radius }), {
        inHandle: transformLayerPoint(layer, { x, y: y + height - radius + handleLength }),
      }),
      createPathAnchor(transformLocalPoint(layer, { x, y: y + radius }), {
        outHandle: transformLayerPoint(layer, { x, y: y + radius - handleLength }),
      }),
    ];

  return createPathData([createSubPath(anchors, true)]);
}

function createEllipsePathData(layer: ShapeLayer): PathData {
  const padding = shapePadding(layer);
  const x = padding;
  const y = padding;
  const width = Math.max(1, layer.shapeData.width);
  const height = Math.max(1, layer.shapeData.height);
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  const radiusX = width / 2;
  const radiusY = height / 2;
  const controlX = radiusX * ELLIPSE_KAPPA;
  const controlY = radiusY * ELLIPSE_KAPPA;

  return createPathData([
    createSubPath([
      createPathAnchor(transformLocalPoint(layer, { x: centerX, y }), {
        inHandle: transformLayerPoint(layer, { x: centerX - controlX, y }),
        outHandle: transformLayerPoint(layer, { x: centerX + controlX, y }),
      }),
      createPathAnchor(transformLocalPoint(layer, { x: centerX + radiusX, y: centerY }), {
        inHandle: transformLayerPoint(layer, { x: centerX + radiusX, y: centerY - controlY }),
        outHandle: transformLayerPoint(layer, { x: centerX + radiusX, y: centerY + controlY }),
      }),
      createPathAnchor(transformLocalPoint(layer, { x: centerX, y: centerY + radiusY }), {
        inHandle: transformLayerPoint(layer, { x: centerX + controlX, y: centerY + radiusY }),
        outHandle: transformLayerPoint(layer, { x: centerX - controlX, y: centerY + radiusY }),
      }),
      createPathAnchor(transformLocalPoint(layer, { x, y: centerY }), {
        inHandle: transformLayerPoint(layer, { x, y: centerY + controlY }),
        outHandle: transformLayerPoint(layer, { x, y: centerY - controlY }),
      }),
    ], true),
  ]);
}

function createLinePathData(layer: ShapeLayer): PathData {
  const padding = shapePadding(layer);
  const x = padding;
  const y = padding;
  const width = Math.max(1, layer.shapeData.width);
  const height = Math.max(1, layer.shapeData.height);

  return createPathData([
    createSubPath([
      createPathAnchor(transformLocalPoint(layer, { x, y: y + height })),
      createPathAnchor(transformLocalPoint(layer, { x: x + width, y })),
    ], false),
  ]);
}

export function createPathDataFromShapeLayer(layer: ShapeLayer): PathData {
  switch (layer.shapeData.kind) {
    case "ellipse":
      return createEllipsePathData(layer);
    case "line":
      return createLinePathData(layer);
    case "rectangle":
    default:
      return createRectanglePathData(layer);
  }
}
