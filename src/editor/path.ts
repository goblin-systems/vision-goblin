export interface Point {
  x: number;
  y: number;
}

export type HandleMode = "free" | "aligned" | "mirrored";

export type SubPathOperation = "add" | "subtract";

export interface PathAnchor {
  position: Point;
  inHandle: Point | null;
  outHandle: Point | null;
  handleMode: HandleMode;
}

export interface SubPath {
  anchors: PathAnchor[];
  closed: boolean;
  operation: SubPathOperation;
}

export type FillRule = "nonzero" | "evenodd";

export interface PathData {
  subPaths: SubPath[];
  fillRule: FillRule;
}

export interface PathFill {
  color: string;
}

export interface PathStroke {
  color: string;
  width: number;
  lineCap?: CanvasLineCap;
  lineJoin?: CanvasLineJoin;
  miterLimit?: number;
  dash?: number[];
  dashOffset?: number;
}

export interface TextOnPathData {
  text: string;
  fontFamily: string;
  fontSize: number;
  color: string;
  alignment: "start" | "center" | "end";
  spacing: number;
  offset: number;
  subPathIndex?: number | null;
  reversePath?: boolean;
  flipBaseline?: boolean;
  baselineOffset?: number;
  trimStart?: number;
  trimEnd?: number;
}

export function createPoint(x = 0, y = 0): Point {
  return { x, y };
}

export function clonePoint(point: Point): Point {
  return { x: point.x, y: point.y };
}

export function createPathAnchor(position: Point, options: Partial<Omit<PathAnchor, "position">> = {}): PathAnchor {
  return {
    position: clonePoint(position),
    inHandle: options.inHandle ? clonePoint(options.inHandle) : null,
    outHandle: options.outHandle ? clonePoint(options.outHandle) : null,
    handleMode: options.handleMode ?? "free",
  };
}

export function clonePathAnchor(anchor: PathAnchor): PathAnchor {
  return {
    position: clonePoint(anchor.position),
    inHandle: anchor.inHandle ? clonePoint(anchor.inHandle) : null,
    outHandle: anchor.outHandle ? clonePoint(anchor.outHandle) : null,
    handleMode: anchor.handleMode,
  };
}

export function normalizeSubPathOperation(operation: string | null | undefined): SubPathOperation {
  return operation === "subtract" ? "subtract" : "add";
}

export function createSubPath(anchors: PathAnchor[] = [], closed = false, operation: SubPathOperation = "add"): SubPath {
  return {
    anchors: anchors.map(clonePathAnchor),
    closed,
    operation,
  };
}

export function cloneSubPath(subPath: SubPath): SubPath {
  return {
    anchors: subPath.anchors.map(clonePathAnchor),
    closed: subPath.closed,
    operation: normalizeSubPathOperation(subPath.operation),
  };
}

export function createPathData(subPaths: SubPath[] = [], fillRule: FillRule = "nonzero"): PathData {
  return {
    subPaths: subPaths.map(cloneSubPath),
    fillRule,
  };
}

export function clonePathData(pathData: PathData): PathData {
  return {
    subPaths: pathData.subPaths.map(cloneSubPath),
    fillRule: pathData.fillRule,
  };
}

export function clonePathFill(fill: PathFill | null): PathFill | null {
  return fill ? { color: fill.color } : null;
}

export function clonePathStroke(stroke: PathStroke | null): PathStroke | null {
  if (!stroke) {
    return null;
  }
  return {
    color: stroke.color,
    width: stroke.width,
    lineCap: stroke.lineCap,
    lineJoin: stroke.lineJoin,
    miterLimit: stroke.miterLimit,
    dash: stroke.dash ? [...stroke.dash] : undefined,
    dashOffset: stroke.dashOffset,
  };
}

export function cloneTextOnPathData(textOnPath: TextOnPathData | null): TextOnPathData | null {
  if (!textOnPath) {
    return null;
  }
  return {
    text: textOnPath.text,
    fontFamily: textOnPath.fontFamily,
    fontSize: textOnPath.fontSize,
    color: textOnPath.color,
    alignment: textOnPath.alignment,
    spacing: textOnPath.spacing,
    offset: textOnPath.offset,
    subPathIndex: textOnPath.subPathIndex ?? null,
    reversePath: textOnPath.reversePath ?? false,
    flipBaseline: textOnPath.flipBaseline ?? false,
    baselineOffset: textOnPath.baselineOffset ?? 0,
    trimStart: textOnPath.trimStart ?? 0,
    trimEnd: textOnPath.trimEnd ?? 0,
  };
}

export function translatePoint(point: Point, dx: number, dy: number): Point {
  return { x: point.x + dx, y: point.y + dy };
}

export function translatePathData(pathData: PathData, dx: number, dy: number): PathData {
  return {
    fillRule: pathData.fillRule,
    subPaths: pathData.subPaths.map((subPath) => ({
      closed: subPath.closed,
      operation: normalizeSubPathOperation(subPath.operation),
      anchors: subPath.anchors.map((anchor) => ({
        position: translatePoint(anchor.position, dx, dy),
        inHandle: anchor.inHandle ? translatePoint(anchor.inHandle, dx, dy) : null,
        outHandle: anchor.outHandle ? translatePoint(anchor.outHandle, dx, dy) : null,
        handleMode: anchor.handleMode,
      })),
    })),
  };
}
