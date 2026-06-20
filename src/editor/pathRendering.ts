import {
  getPreferredSubPathMeasure,
  getPathBounds,
  getPointAtMeasuredDistance,
  isValidPathData,
  reversePathMeasure,
  type PathBounds,
  type PathMeasureResult,
} from "./pathGeometry";
import { paintCompoundPathFill, tracePathStrokeToContext } from "./pathComposition";
import type { PathLayer } from "./types";

function createLayerCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function getLayerContext(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("2D context unavailable for layer");
  }
  return ctx;
}

function cloneCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const canvas = createLayerCanvas(source.width, source.height);
  canvas.getContext("2d")?.drawImage(source, 0, 0);
  return canvas;
}

function syncLayerSource(layer: PathLayer) {
  layer.sourceCanvas = cloneCanvas(layer.canvas);
}

function mergeBounds(bounds: PathBounds | null, next: PathBounds | null): PathBounds | null {
  if (!bounds) return next;
  if (!next) return bounds;
  const minX = Math.min(bounds.x, next.x);
  const minY = Math.min(bounds.y, next.y);
  const maxX = Math.max(bounds.x + bounds.width, next.x + next.width);
  const maxY = Math.max(bounds.y + bounds.height, next.y + next.height);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function buildTextOnPathFont(textOnPath: NonNullable<PathLayer["pathData"]["textOnPath"]>) {
  return `400 ${Math.max(1, textOnPath.fontSize)}px ${textOnPath.fontFamily || "Georgia"}`;
}

interface TextOnPathGlyphMetric {
  glyph: string;
  width: number;
  ascent: number;
  descent: number;
}

export interface TextOnPathGlyphPlacement extends TextOnPathGlyphMetric {
  x: number;
  y: number;
  angle: number;
  pathDistance: number;
}

export interface TextOnPathLayout {
  subPathIndex: number;
  measurement: PathMeasureResult;
  trimmedStart: number;
  trimmedEnd: number;
  placements: TextOnPathGlyphPlacement[];
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function getTextOnPathGlyphMetrics(
  ctx: CanvasRenderingContext2D,
  textOnPath: NonNullable<PathLayer["pathData"]["textOnPath"]>,
): TextOnPathGlyphMetric[] {
  ctx.font = buildTextOnPathFont(textOnPath);
  return Array.from(textOnPath.text, (glyph) => {
    const metrics = ctx.measureText(glyph);
    const width = Math.max(0, metrics.width);
    const ascent = metrics.actualBoundingBoxAscent ?? (textOnPath.fontSize * 0.8);
    const descent = metrics.actualBoundingBoxDescent ?? (textOnPath.fontSize * 0.2);
    return { glyph, width, ascent, descent };
  });
}

export function getTextOnPathLayout(ctx: CanvasRenderingContext2D, layer: PathLayer): TextOnPathLayout | null {
  const textOnPath = layer.pathData.textOnPath;
  if (!textOnPath || !textOnPath.text) {
    return null;
  }

  const selected = getPreferredSubPathMeasure(layer.pathData.path, textOnPath.subPathIndex ?? null, 0.75);
  if (!selected || selected.measurement.length <= 0) {
    return null;
  }

  const measurement = textOnPath.reversePath ? reversePathMeasure(selected.measurement) : selected.measurement;
  const trimmedStart = clamp(textOnPath.trimStart ?? 0, 0, measurement.length);
  const trimmedEnd = clamp(measurement.length - (textOnPath.trimEnd ?? 0), 0, measurement.length);
  const availableStart = Math.min(trimmedStart, trimmedEnd);
  const availableEnd = Math.max(trimmedStart, trimmedEnd);
  const availableLength = Math.max(0, availableEnd - availableStart);

  const glyphMetrics = getTextOnPathGlyphMetrics(ctx, textOnPath);

  const totalAdvance = glyphMetrics.reduce((sum, glyph, index) => {
    return sum + glyph.width + (index < glyphMetrics.length - 1 ? textOnPath.spacing : 0);
  }, 0);
  const alignmentOffset = textOnPath.alignment === "center"
    ? (availableLength - totalAdvance) / 2
    : textOnPath.alignment === "end"
      ? availableLength - totalAdvance
      : 0;
  let cursor = availableStart + alignmentOffset + textOnPath.offset;

  const baselineDirection = textOnPath.flipBaseline ? -1 : 1;
  const baselineOffset = textOnPath.baselineOffset ?? 0;
  const placements: TextOnPathGlyphPlacement[] = [];

  for (let index = 0; index < glyphMetrics.length; index += 1) {
    const glyph = glyphMetrics[index];
    const centerDistance = cursor + glyph.width / 2;
    if (centerDistance < availableStart || centerDistance > availableEnd) {
      cursor += glyph.width + textOnPath.spacing;
      continue;
    }
    const position = getPointAtMeasuredDistance(measurement, centerDistance);
    if (position) {
      const angle = Math.atan2(position.tangent.y, position.tangent.x);
      const normalX = -Math.sin(angle);
      const normalY = Math.cos(angle);
      const baselineDistance = (baselineDirection * (((glyph.ascent - glyph.descent) / 2) + baselineOffset));
      placements.push({
        glyph: glyph.glyph,
        x: position.point.x + normalX * baselineDistance,
        y: position.point.y + normalY * baselineDistance,
        angle: angle + (textOnPath.flipBaseline ? Math.PI : 0),
        width: glyph.width,
        ascent: glyph.ascent,
        descent: glyph.descent,
        pathDistance: centerDistance,
      });
    }
    cursor += glyph.width + textOnPath.spacing;
  }

  return {
    subPathIndex: selected.subPathIndex,
    measurement,
    trimmedStart: availableStart,
    trimmedEnd: availableEnd,
    placements,
  };
}

function getTextOnPathBounds(ctx: CanvasRenderingContext2D, layer: PathLayer): PathBounds | null {
  const layout = getTextOnPathLayout(ctx, layer);
  const placements = layout?.placements ?? [];
  if (placements.length === 0) {
    return null;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const placement of placements) {
    const corners = [
      { x: -placement.width / 2, y: -placement.ascent },
      { x: placement.width / 2, y: -placement.ascent },
      { x: placement.width / 2, y: placement.descent },
      { x: -placement.width / 2, y: placement.descent },
    ];
    const cos = Math.cos(placement.angle);
    const sin = Math.sin(placement.angle);
    for (const corner of corners) {
      const x = placement.x + (corner.x * cos) - (corner.y * sin);
      const y = placement.y + (corner.x * sin) + (corner.y * cos);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }

  if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
    return null;
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

function drawTextOnPath(ctx: CanvasRenderingContext2D, layer: PathLayer, offsetX: number, offsetY: number) {
  const textOnPath = layer.pathData.textOnPath;
  if (!textOnPath || !textOnPath.text) {
    return;
  }

  const layout = getTextOnPathLayout(ctx, layer);
  const placements = layout?.placements ?? [];
  if (placements.length === 0) {
    return;
  }

  ctx.save();
  ctx.font = buildTextOnPathFont(textOnPath);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = textOnPath.color || "#f8fafc";

  for (const placement of placements) {
    ctx.save();
    ctx.translate(placement.x + offsetX, placement.y + offsetY);
    ctx.rotate(placement.angle);
    ctx.fillText(placement.glyph, 0, 0);
    ctx.restore();
  }

  ctx.restore();
}

export function tracePathToContext(
  ctx: CanvasRenderingContext2D,
  pathData: PathLayer["pathData"]["path"],
  offsetX = 0,
  offsetY = 0,
) {
  tracePathStrokeToContext(ctx, pathData, offsetX, offsetY);
}

export function renderPathLayer(layer: PathLayer) {
  const snapshot = renderPathLayerSnapshot(layer);
  layer.canvas = snapshot.canvas;
  layer.x = snapshot.left;
  layer.y = snapshot.top;
  layer.fillColor = layer.pathData.fill?.color ?? layer.pathData.stroke?.color ?? layer.pathData.textOnPath?.color ?? undefined;
  syncLayerSource(layer);
}

export function renderPathLayerSnapshot(layer: PathLayer, renderScale = 1) {
  const strokeWidth = layer.pathData.stroke?.width ?? 0;
  const baseBounds = isValidPathData(layer.pathData.path) ? getPathBounds(layer.pathData.path, strokeWidth) : null;
  const measureCanvas = createLayerCanvas(1, 1);
  const measureContext = getLayerContext(measureCanvas);
  const textBounds = getTextOnPathBounds(measureContext, layer);
  const bounds = mergeBounds(baseBounds, textBounds);
  if (!bounds) {
    return { canvas: createLayerCanvas(1, 1), left: 0, top: 0 };
  }

  const left = Math.floor(bounds.x);
  const top = Math.floor(bounds.y);
  const right = Math.ceil(bounds.x + bounds.width);
  const bottom = Math.ceil(bounds.y + bounds.height);
  const logicalWidth = Math.max(1, right - left);
  const logicalHeight = Math.max(1, bottom - top);
  const safeScale = Math.max(1, renderScale);
  const canvas = createLayerCanvas(
    Math.max(1, Math.ceil(logicalWidth * safeScale)),
    Math.max(1, Math.ceil(logicalHeight * safeScale)),
  );
  const ctx = getLayerContext(canvas);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(safeScale, safeScale);

  if (layer.pathData.fill) {
    paintCompoundPathFill(ctx, layer.pathData.path, layer.pathData.fill.color, -left, -top, safeScale, canvas.width, canvas.height);
  }
  if (layer.pathData.stroke && layer.pathData.stroke.width > 0) {
    ctx.beginPath();
    tracePathToContext(ctx, layer.pathData.path, -left, -top);
    ctx.strokeStyle = layer.pathData.stroke.color;
    ctx.lineWidth = layer.pathData.stroke.width;
    ctx.lineCap = layer.pathData.stroke.lineCap ?? "round";
    ctx.lineJoin = layer.pathData.stroke.lineJoin ?? "round";
    ctx.miterLimit = layer.pathData.stroke.miterLimit ?? 10;
    ctx.setLineDash(layer.pathData.stroke.dash ?? []);
    ctx.lineDashOffset = layer.pathData.stroke.dashOffset ?? 0;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineDashOffset = 0;
  }
  drawTextOnPath(ctx, layer, -left, -top);

  return { canvas, left, top };
}
