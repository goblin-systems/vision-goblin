import type { PathAnchor, PathData, Point, SubPath } from "./path";

export interface CubicBezierSegment {
  start: Point;
  control1: Point;
  control2: Point;
  end: Point;
}

export interface PathBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FlattenedPoint extends Point {
  t: number;
}

export interface NearestPointResult {
  point: Point;
  distance: number;
  distanceSquared: number;
  t: number;
  segmentIndex: number;
}

export interface PathLengthSample extends Point {
  length: number;
}

export interface PathMeasureResult {
  samples: PathLengthSample[];
  length: number;
}

export interface PathPositionAtDistanceResult {
  point: Point;
  tangent: Point;
  length: number;
}

export interface SubPathMeasureEntry {
  subPathIndex: number;
  measurement: PathMeasureResult;
}

function lerp(a: number, b: number, t: number) {
  return a + ((b - a) * t);
}

function lerpPoint(a: Point, b: Point, t: number): Point {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

function solveQuadratic(a: number, b: number, c: number): number[] {
  if (Math.abs(a) < 1e-9) {
    if (Math.abs(b) < 1e-9) {
      return [];
    }
    return [-c / b];
  }
  const discriminant = (b * b) - (4 * a * c);
  if (discriminant < 0) {
    return [];
  }
  if (discriminant === 0) {
    return [-b / (2 * a)];
  }
  const root = Math.sqrt(discriminant);
  return [(-b + root) / (2 * a), (-b - root) / (2 * a)];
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

function expandBounds(bounds: PathBounds, amount: number): PathBounds {
  return {
    x: bounds.x - amount,
    y: bounds.y - amount,
    width: bounds.width + (amount * 2),
    height: bounds.height + (amount * 2),
  };
}

function isFinitePoint(point: Point) {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

export function getCubicSegmentBetweenAnchors(start: PathAnchor, end: PathAnchor): CubicBezierSegment {
  return {
    start: start.position,
    control1: start.outHandle ?? start.position,
    control2: end.inHandle ?? end.position,
    end: end.position,
  };
}

export function evaluateCubicBezier(segment: CubicBezierSegment, t: number): Point {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const mt3 = mt2 * mt;
  const t2 = t * t;
  const t3 = t2 * t;
  return {
    x: (segment.start.x * mt3) + (3 * segment.control1.x * mt2 * t) + (3 * segment.control2.x * mt * t2) + (segment.end.x * t3),
    y: (segment.start.y * mt3) + (3 * segment.control1.y * mt2 * t) + (3 * segment.control2.y * mt * t2) + (segment.end.y * t3),
  };
}

export function evaluateCubicBezierTangent(segment: CubicBezierSegment, t: number): Point {
  const mt = 1 - t;
  return {
    x: (3 * mt * mt * (segment.control1.x - segment.start.x)) + (6 * mt * t * (segment.control2.x - segment.control1.x)) + (3 * t * t * (segment.end.x - segment.control2.x)),
    y: (3 * mt * mt * (segment.control1.y - segment.start.y)) + (6 * mt * t * (segment.control2.y - segment.control1.y)) + (3 * t * t * (segment.end.y - segment.control2.y)),
  };
}

export function splitCubicBezier(segment: CubicBezierSegment, t: number): [CubicBezierSegment, CubicBezierSegment] {
  const p01 = lerpPoint(segment.start, segment.control1, t);
  const p12 = lerpPoint(segment.control1, segment.control2, t);
  const p23 = lerpPoint(segment.control2, segment.end, t);
  const p012 = lerpPoint(p01, p12, t);
  const p123 = lerpPoint(p12, p23, t);
  const point = lerpPoint(p012, p123, t);
  return [
    { start: segment.start, control1: p01, control2: p012, end: point },
    { start: point, control1: p123, control2: p23, end: segment.end },
  ];
}

export function getCubicBezierBounds(segment: CubicBezierSegment): PathBounds {
  const tValues = [0, 1];
  const derivativeRoots = (start: number, control1: number, control2: number, end: number) => {
    const a = -start + (3 * control1) - (3 * control2) + end;
    const b = (3 * start) - (6 * control1) + (3 * control2);
    const c = (-3 * start) + (3 * control1);
    return solveQuadratic(3 * a, 2 * b, c).filter((value) => value > 0 && value < 1);
  };
  tValues.push(...derivativeRoots(segment.start.x, segment.control1.x, segment.control2.x, segment.end.x));
  tValues.push(...derivativeRoots(segment.start.y, segment.control1.y, segment.control2.y, segment.end.y));
  const points = tValues.map((t) => evaluateCubicBezier(segment, t));
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function approximateCubicBezierLength(segment: CubicBezierSegment, tolerance = 0.5, depth = 0): number {
  const chord = Math.hypot(segment.end.x - segment.start.x, segment.end.y - segment.start.y);
  const controlNet = Math.hypot(segment.control1.x - segment.start.x, segment.control1.y - segment.start.y)
    + Math.hypot(segment.control2.x - segment.control1.x, segment.control2.y - segment.control1.y)
    + Math.hypot(segment.end.x - segment.control2.x, segment.end.y - segment.control2.y);
  if (depth >= 12 || Math.abs(controlNet - chord) <= tolerance) {
    return (controlNet + chord) / 2;
  }
  const [left, right] = splitCubicBezier(segment, 0.5);
  return approximateCubicBezierLength(left, tolerance, depth + 1) + approximateCubicBezierLength(right, tolerance, depth + 1);
}

export function flattenCubicBezier(segment: CubicBezierSegment, tolerance = 0.5): FlattenedPoint[] {
  const result: FlattenedPoint[] = [{ ...segment.start, t: 0 }];
  const walk = (current: CubicBezierSegment, t0: number, t1: number, depth: number) => {
    const chord = Math.hypot(current.end.x - current.start.x, current.end.y - current.start.y);
    const controlNet = Math.hypot(current.control1.x - current.start.x, current.control1.y - current.start.y)
      + Math.hypot(current.control2.x - current.control1.x, current.control2.y - current.control1.y)
      + Math.hypot(current.end.x - current.control2.x, current.end.y - current.control2.y);
    if (depth >= 12 || Math.abs(controlNet - chord) <= tolerance) {
      result.push({ ...current.end, t: t1 });
      return;
    }
    const [left, right] = splitCubicBezier(current, 0.5);
    const mid = (t0 + t1) / 2;
    walk(left, t0, mid, depth + 1);
    walk(right, mid, t1, depth + 1);
  };
  walk(segment, 0, 1, 0);
  return result;
}

export function getSubPathSegments(subPath: SubPath): CubicBezierSegment[] {
  if (subPath.anchors.length < 2) {
    return [];
  }
  const segments: CubicBezierSegment[] = [];
  for (let index = 1; index < subPath.anchors.length; index += 1) {
    segments.push(getCubicSegmentBetweenAnchors(subPath.anchors[index - 1], subPath.anchors[index]));
  }
  if (subPath.closed) {
    segments.push(getCubicSegmentBetweenAnchors(subPath.anchors[subPath.anchors.length - 1], subPath.anchors[0]));
  }
  return segments;
}

export function measureSubPath(subPath: SubPath, tolerance = 0.5): PathMeasureResult {
  const samples: PathLengthSample[] = [];
  let totalLength = 0;

  for (const segment of getSubPathSegments(subPath)) {
    const flattened = flattenCubicBezier(segment, tolerance);
    for (let index = 0; index < flattened.length; index += 1) {
      const point = flattened[index];
      if (samples.length === 0) {
        samples.push({ x: point.x, y: point.y, length: 0 });
        continue;
      }
      const last = samples[samples.length - 1];
      const distance = Math.hypot(point.x - last.x, point.y - last.y);
      if (distance <= 1e-9) {
        continue;
      }
      totalLength += distance;
      samples.push({ x: point.x, y: point.y, length: totalLength });
    }
  }

  return { samples, length: totalLength };
}

export function getLongestSubPathMeasure(pathData: PathData, tolerance = 0.5): PathMeasureResult | null {
  let best: PathMeasureResult | null = null;
  for (const subPath of pathData.subPaths) {
    const measured = measureSubPath(subPath, tolerance);
    if (measured.samples.length < 2 || measured.length <= 0) {
      continue;
    }
    if (!best || measured.length > best.length) {
      best = measured;
    }
  }
  return best;
}

export function getMeasuredSubPaths(pathData: PathData, tolerance = 0.5): SubPathMeasureEntry[] {
  const measured: SubPathMeasureEntry[] = [];
  pathData.subPaths.forEach((subPath, subPathIndex) => {
    const measurement = measureSubPath(subPath, tolerance);
    if (measurement.samples.length < 2 || measurement.length <= 0) {
      return;
    }
    measured.push({ subPathIndex, measurement });
  });
  return measured;
}

export function getPreferredSubPathMeasure(
  pathData: PathData,
  subPathIndex?: number | null,
  tolerance = 0.5,
): SubPathMeasureEntry | null {
  const measured = getMeasuredSubPaths(pathData, tolerance);
  if (measured.length === 0) {
    return null;
  }
  if (subPathIndex !== null && subPathIndex !== undefined) {
    const explicit = measured.find((entry) => entry.subPathIndex === subPathIndex);
    if (explicit) {
      return explicit;
    }
  }
  return measured.reduce((best, entry) => (entry.measurement.length > best.measurement.length ? entry : best));
}

export function reversePathMeasure(measurement: PathMeasureResult): PathMeasureResult {
  if (measurement.samples.length === 0) {
    return { samples: [], length: 0 };
  }
  const reversedSamples = measurement.samples
    .slice()
    .reverse()
    .map((sample) => ({
      x: sample.x,
      y: sample.y,
      length: measurement.length - sample.length,
    }))
    .sort((left, right) => left.length - right.length);
  return {
    samples: reversedSamples,
    length: measurement.length,
  };
}

export function getPointAtMeasuredDistance(measurement: PathMeasureResult, distance: number): PathPositionAtDistanceResult | null {
  if (measurement.samples.length < 2 || measurement.length <= 0) {
    return null;
  }

  const resolvedDistance = clamp(distance, 0, measurement.length);
  const samples = measurement.samples;

  for (let index = 1; index < samples.length; index += 1) {
    const start = samples[index - 1];
    const end = samples[index];
    if (resolvedDistance > end.length && index < samples.length - 1) {
      continue;
    }
    const segmentLength = end.length - start.length;
    const t = segmentLength <= 1e-9 ? 0 : (resolvedDistance - start.length) / segmentLength;
    const point = {
      x: lerp(start.x, end.x, t),
      y: lerp(start.y, end.y, t),
    };
    const tangent = {
      x: end.x - start.x,
      y: end.y - start.y,
    };
    return { point, tangent, length: resolvedDistance };
  }

  const last = samples[samples.length - 1];
  const previous = samples[samples.length - 2];
  return {
    point: { x: last.x, y: last.y },
    tangent: { x: last.x - previous.x, y: last.y - previous.y },
    length: resolvedDistance,
  };
}

export function getPointAtPathDistance(pathData: PathData, distance: number, tolerance = 0.5): PathPositionAtDistanceResult | null {
  const measurement = getLongestSubPathMeasure(pathData, tolerance);
  if (!measurement) {
    return null;
  }
  return getPointAtMeasuredDistance(measurement, distance);
}

export function getSubPathBounds(subPath: SubPath): PathBounds | null {
  if (subPath.anchors.length === 0) {
    return null;
  }
  if (subPath.anchors.length === 1) {
    const point = subPath.anchors[0].position;
    return { x: point.x, y: point.y, width: 0, height: 0 };
  }
  let bounds: PathBounds | null = null;
  for (const segment of getSubPathSegments(subPath)) {
    bounds = mergeBounds(bounds, getCubicBezierBounds(segment));
  }
  return bounds;
}

export function getPathBounds(pathData: PathData, strokeWidth = 0): PathBounds | null {
  let bounds: PathBounds | null = null;
  for (const subPath of pathData.subPaths) {
    bounds = mergeBounds(bounds, getSubPathBounds(subPath));
  }
  if (!bounds) {
    return null;
  }
  return strokeWidth > 0 ? expandBounds(bounds, strokeWidth / 2) : bounds;
}

export function getNearestPointOnSubPath(subPath: SubPath, point: Point, tolerance = 0.5): NearestPointResult | null {
  const segments = getSubPathSegments(subPath);
  let best: NearestPointResult | null = null;
  segments.forEach((segment, segmentIndex) => {
    const flattened = flattenCubicBezier(segment, tolerance);
    for (let index = 1; index < flattened.length; index += 1) {
      const start = flattened[index - 1];
      const end = flattened[index];
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const lengthSquared = (dx * dx) + (dy * dy);
      const projected = lengthSquared <= 0 ? 0 : (((point.x - start.x) * dx) + ((point.y - start.y) * dy)) / lengthSquared;
      const clamped = Math.max(0, Math.min(1, projected));
      const nearest = { x: start.x + (dx * clamped), y: start.y + (dy * clamped) };
      const distanceSquared = ((point.x - nearest.x) ** 2) + ((point.y - nearest.y) ** 2);
      if (!best || distanceSquared < best.distanceSquared) {
        best = {
          point: nearest,
          distance: Math.sqrt(distanceSquared),
          distanceSquared,
          t: lerp(start.t, end.t, clamped),
          segmentIndex,
        };
      }
    }
  });
  return best;
}

export function getNearestPointOnPath(pathData: PathData, point: Point, tolerance = 0.5): NearestPointResult | null {
  let best: NearestPointResult | null = null;
  for (const subPath of pathData.subPaths) {
    const candidate = getNearestPointOnSubPath(subPath, point, tolerance);
    if (candidate && (!best || candidate.distanceSquared < best.distanceSquared)) {
      best = candidate;
    }
  }
  return best;
}

export function isValidPathData(pathData: PathData): boolean {
  return pathData.subPaths.every((subPath) => subPath.anchors.every((anchor) => isFinitePoint(anchor.position)));
}
