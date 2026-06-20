import { renderPathLayerSnapshot } from "./pathRendering";
import type { Layer, ShapeLayer } from "./types";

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

function rotateCanvas(source: HTMLCanvasElement, rotationDeg: number) {
  const angle = (rotationDeg * Math.PI) / 180;
  const sin = Math.abs(Math.sin(angle));
  const cos = Math.abs(Math.cos(angle));
  const width = Math.max(1, Math.ceil(source.width * cos + source.height * sin));
  const height = Math.max(1, Math.ceil(source.width * sin + source.height * cos));
  const canvas = createLayerCanvas(width, height);
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.translate(width / 2, height / 2);
    ctx.rotate(angle);
    ctx.drawImage(source, -source.width / 2, -source.height / 2);
  }
  return canvas;
}

function getShapeLayerPadding(layer: ShapeLayer) {
  return Math.ceil(Math.max(layer.shapeData.strokeWidth, layer.shapeData.kind === "line" ? 2 : 0) + 2);
}

export function renderShapeLayerSnapshot(layer: ShapeLayer, renderScale = 1) {
  const safeScale = Math.max(1, renderScale);
  const padding = getShapeLayerPadding(layer);
  const logicalWidth = Math.max(1, Math.ceil(layer.shapeData.width + padding * 2));
  const logicalHeight = Math.max(1, Math.ceil(layer.shapeData.height + padding * 2));
  const baseCanvas = createLayerCanvas(
    Math.max(1, Math.ceil(logicalWidth * safeScale)),
    Math.max(1, Math.ceil(logicalHeight * safeScale)),
  );
  const ctx = getLayerContext(baseCanvas);
  const x = padding;
  const y = padding;
  const w = Math.max(1, layer.shapeData.width);
  const h = Math.max(1, layer.shapeData.height);
  ctx.clearRect(0, 0, baseCanvas.width, baseCanvas.height);
  ctx.scale(safeScale, safeScale);
  ctx.beginPath();
  if (layer.shapeData.kind === "ellipse") {
    ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  } else if (layer.shapeData.kind === "line") {
    ctx.moveTo(x, y + h);
    ctx.lineTo(x + w, y);
  } else {
    const radius = Math.max(0, Math.min(layer.shapeData.cornerRadius, w / 2, h / 2));
    ctx.roundRect(x, y, w, h, radius);
  }
  if (layer.shapeData.fillColor && layer.shapeData.kind !== "line") {
    ctx.fillStyle = layer.shapeData.fillColor;
    ctx.fill();
  }
  if (layer.shapeData.strokeColor) {
    ctx.strokeStyle = layer.shapeData.strokeColor;
    ctx.lineWidth = Math.max(1, layer.shapeData.strokeWidth);
    ctx.stroke();
  }

  const canvas = layer.shapeData.rotationDeg ? rotateCanvas(baseCanvas, layer.shapeData.rotationDeg) : baseCanvas;
  return { canvas };
}

function getContextRenderScale(ctx: CanvasRenderingContext2D) {
  if (typeof ctx.getTransform !== "function") {
    return 1;
  }
  const transform = ctx.getTransform();
  const scaleX = Math.hypot(transform.a, transform.b);
  const scaleY = Math.hypot(transform.c, transform.d);
  return Math.max(scaleX, scaleY);
}

export function getVectorLayerRenderSource(ctx: CanvasRenderingContext2D, layer: Layer) {
  if (layer.type !== "shape" && layer.type !== "path") {
    return null;
  }

  const renderScale = Math.min(8, Math.max(1, Math.ceil(getContextRenderScale(ctx))));
  if (renderScale <= 1) {
    return null;
  }

  return layer.type === "shape"
    ? renderShapeLayerSnapshot(layer, renderScale).canvas
    : renderPathLayerSnapshot(layer, renderScale).canvas;
}
