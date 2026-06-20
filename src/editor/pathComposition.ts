import { flattenCubicBezier, getSubPathSegments } from "./pathGeometry";
import { normalizeSubPathOperation, type FillRule, type PathData, type Point, type SubPath } from "./path";

type Rgba = { r: number; g: number; b: number; a: number };

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function getContextCanvasSize(ctx: CanvasRenderingContext2D) {
  const canvasLike = ctx as unknown as { canvas?: { width?: number; height?: number } };
  return {
    width: canvasLike.canvas?.width ?? 0,
    height: canvasLike.canvas?.height ?? 0,
  };
}

function getContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D context unavailable for path composition");
  }
  return ctx;
}

function pointsEqual(left: Point, right: Point) {
  return Math.abs(left.x - right.x) <= 1e-6 && Math.abs(left.y - right.y) <= 1e-6;
}

function getSubPathFillPolygon(subPath: SubPath, tolerance = 0.75): Point[] {
  if (!subPath.closed || subPath.anchors.length < 2) {
    return [];
  }
  const points: Point[] = [];
  for (const segment of getSubPathSegments(subPath)) {
    const flattened = flattenCubicBezier(segment, tolerance);
    flattened.forEach((point, index) => {
      if (points.length > 0 && index === 0) {
        return;
      }
      points.push({ x: point.x, y: point.y });
    });
  }
  if (points.length > 1 && pointsEqual(points[0]!, points[points.length - 1]!)) {
    points.pop();
  }
  return points;
}

function getPolygonBounds(points: Point[]) {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return {
    minX,
    minY,
    maxX,
    maxY,
  };
}

function isPointInPolygonEvenOdd(point: Point, polygon: Point[]) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index, index += 1) {
    const current = polygon[index]!;
    const prior = polygon[previous]!;
    const intersects = ((current.y > point.y) !== (prior.y > point.y))
      && (point.x < ((prior.x - current.x) * (point.y - current.y)) / ((prior.y - current.y) || 1e-9) + current.x);
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

function isLeft(start: Point, end: Point, point: Point) {
  return ((end.x - start.x) * (point.y - start.y)) - ((point.x - start.x) * (end.y - start.y));
}

function isPointInPolygonNonZero(point: Point, polygon: Point[]) {
  let winding = 0;
  for (let index = 0; index < polygon.length; index += 1) {
    const start = polygon[index]!;
    const end = polygon[(index + 1) % polygon.length]!;
    if (start.y <= point.y) {
      if (end.y > point.y && isLeft(start, end, point) > 0) {
        winding += 1;
      }
    } else if (end.y <= point.y && isLeft(start, end, point) < 0) {
      winding -= 1;
    }
  }
  return winding !== 0;
}

function isPointInsidePolygon(point: Point, polygon: Point[], fillRule: FillRule) {
  return fillRule === "evenodd"
    ? isPointInPolygonEvenOdd(point, polygon)
    : isPointInPolygonNonZero(point, polygon);
}

function resolveCssColor(color: string): Rgba {
  const canvas = createCanvas(1, 1);
  const ctx = getContext(canvas);
  ctx.clearRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const data = ctx.getImageData(0, 0, 1, 1).data;
  return {
    r: data[0] ?? 0,
    g: data[1] ?? 0,
    b: data[2] ?? 0,
    a: data[3] ?? 0,
  };
}

export function traceSubPathToContext(
  ctx: CanvasRenderingContext2D,
  subPath: SubPath,
  offsetX = 0,
  offsetY = 0,
) {
  const firstAnchor = subPath.anchors[0];
  if (!firstAnchor) {
    return;
  }
  ctx.moveTo(firstAnchor.position.x + offsetX, firstAnchor.position.y + offsetY);
  for (let index = 1; index < subPath.anchors.length; index += 1) {
    const previous = subPath.anchors[index - 1]!;
    const current = subPath.anchors[index]!;
    ctx.bezierCurveTo(
      (previous.outHandle ?? previous.position).x + offsetX,
      (previous.outHandle ?? previous.position).y + offsetY,
      (current.inHandle ?? current.position).x + offsetX,
      (current.inHandle ?? current.position).y + offsetY,
      current.position.x + offsetX,
      current.position.y + offsetY,
    );
  }
  if (subPath.closed && subPath.anchors.length > 1) {
    const last = subPath.anchors[subPath.anchors.length - 1]!;
    ctx.bezierCurveTo(
      (last.outHandle ?? last.position).x + offsetX,
      (last.outHandle ?? last.position).y + offsetY,
      (firstAnchor.inHandle ?? firstAnchor.position).x + offsetX,
      (firstAnchor.inHandle ?? firstAnchor.position).y + offsetY,
      firstAnchor.position.x + offsetX,
      firstAnchor.position.y + offsetY,
    );
    ctx.closePath();
  }
}

export function tracePathStrokeToContext(
  ctx: CanvasRenderingContext2D,
  pathData: PathData,
  offsetX = 0,
  offsetY = 0,
) {
  for (const subPath of pathData.subPaths) {
    traceSubPathToContext(ctx, subPath, offsetX, offsetY);
  }
}

export function clipCanvasToCompoundPath(
  source: HTMLCanvasElement,
  pathData: PathData,
  options: {
    offsetX?: number;
    offsetY?: number;
    scale?: number;
  } = {},
) {
  const clipped = createCanvas(source.width, source.height);
  const clippedCtx = getContext(clipped);
  clippedCtx.drawImage(source, 0, 0);

  const mask = createCanvas(source.width, source.height);
  rasterizeCompoundPathToMask(mask, pathData, {
    offsetX: options.offsetX ?? 0,
    offsetY: options.offsetY ?? 0,
    scale: options.scale ?? 1,
  });

  clippedCtx.globalCompositeOperation = "destination-in";
  clippedCtx.drawImage(mask, 0, 0);
  clippedCtx.globalCompositeOperation = "source-over";
  return clipped;
}

export function rasterizeCompoundPathToMask(
  mask: HTMLCanvasElement,
  pathData: PathData,
  options: { offsetX?: number; offsetY?: number; clear?: boolean; tolerance?: number; scale?: number } = {},
) {
  const offsetX = options.offsetX ?? 0;
  const offsetY = options.offsetY ?? 0;
  const tolerance = options.tolerance ?? 0.75;
  const scale = Math.max(1e-6, options.scale ?? 1);
  const ctx = getContext(mask);
  const imageData = options.clear === false
    ? ctx.getImageData(0, 0, mask.width, mask.height)
    : ctx.createImageData(mask.width, mask.height);
  const data = imageData.data;

  for (const subPath of pathData.subPaths) {
    const polygon = getSubPathFillPolygon(subPath, tolerance);
    if (polygon.length < 3) {
      continue;
    }
    const bounds = getPolygonBounds(polygon);
    const startX = Math.max(0, Math.floor((bounds.minX + offsetX) * scale));
    const startY = Math.max(0, Math.floor((bounds.minY + offsetY) * scale));
    const endX = Math.min(mask.width, Math.ceil((bounds.maxX + offsetX) * scale));
    const endY = Math.min(mask.height, Math.ceil((bounds.maxY + offsetY) * scale));
    const operation = normalizeSubPathOperation(subPath.operation);

    for (let y = startY; y < endY; y += 1) {
      for (let x = startX; x < endX; x += 1) {
        const point = {
          x: ((x + 0.5) / scale) - offsetX,
          y: ((y + 0.5) / scale) - offsetY,
        };
        if (!isPointInsidePolygon(point, polygon, pathData.fillRule)) {
          continue;
        }
        const index = ((y * mask.width) + x) * 4;
        if (operation === "subtract") {
          data[index] = 0;
          data[index + 1] = 0;
          data[index + 2] = 0;
          data[index + 3] = 0;
        } else {
          data[index] = 255;
          data[index + 1] = 255;
          data[index + 2] = 255;
          data[index + 3] = 255;
        }
      }
    }
  }

  ctx.putImageData(imageData, 0, 0);
}

export function paintCompoundPathFill(
  ctx: CanvasRenderingContext2D,
  pathData: PathData,
  color: string,
  offsetX = 0,
  offsetY = 0,
  scale = 1,
  targetWidth?: number,
  targetHeight?: number,
) {
  const contextSize = getContextCanvasSize(ctx);
  const width = targetWidth ?? contextSize.width;
  const height = targetHeight ?? contextSize.height;
  const mask = createCanvas(width, height);
  rasterizeCompoundPathToMask(mask, pathData, { offsetX, offsetY, scale });
  const maskData = getContext(mask).getImageData(0, 0, mask.width, mask.height).data;
  const imageData = ctx.createImageData(mask.width, mask.height);
  const fillData = imageData.data;
  const rgba = resolveCssColor(color);

  for (let index = 0; index < maskData.length; index += 4) {
    if ((maskData[index + 3] ?? 0) <= 0) {
      continue;
    }
    fillData[index] = rgba.r;
    fillData[index + 1] = rgba.g;
    fillData[index + 2] = rgba.b;
    fillData[index + 3] = rgba.a;
  }

  ctx.putImageData(imageData, 0, 0);
}
