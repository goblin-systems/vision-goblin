import { describe, expect, it } from "vitest";
import { createPathAnchor, createPathData, createPoint, createSubPath } from "./path";
import {
  approximateCubicBezierLength,
  evaluateCubicBezier,
  evaluateCubicBezierTangent,
  getCubicBezierBounds,
  getNearestPointOnPath,
  getPathBounds,
  getPointAtPathDistance,
  splitCubicBezier,
} from "./pathGeometry";

function sampleCubicBounds(segment: Parameters<typeof getCubicBezierBounds>[0], steps = 2000) {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (let index = 0; index <= steps; index += 1) {
    const point = evaluateCubicBezier(segment, index / steps);
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }

  return { minX, minY, maxX, maxY };
}

describe("pathGeometry", () => {
  it("evaluates cubic bezier points and tangents", () => {
    const segment = {
      start: createPoint(0, 0),
      control1: createPoint(10, 0),
      control2: createPoint(10, 10),
      end: createPoint(20, 10),
    };

    expect(evaluateCubicBezier(segment, 0)).toEqual({ x: 0, y: 0 });
    expect(evaluateCubicBezier(segment, 1)).toEqual({ x: 20, y: 10 });
    expect(evaluateCubicBezierTangent(segment, 0)).toEqual({ x: 30, y: 0 });
  });

  it("splits cubic beziers into connected halves", () => {
    const segment = {
      start: createPoint(0, 0),
      control1: createPoint(0, 20),
      control2: createPoint(20, 20),
      end: createPoint(20, 0),
    };

    const [left, right] = splitCubicBezier(segment, 0.5);
    expect(left.end).toEqual(right.start);
    expect(left.start).toEqual(segment.start);
    expect(right.end).toEqual(segment.end);
  });

  it("computes cubic and path bounds including curve extrema", () => {
    const segment = {
      start: createPoint(0, 0),
      control1: createPoint(40, 80),
      control2: createPoint(80, -40),
      end: createPoint(120, 20),
    };

    const cubicBounds = getCubicBezierBounds(segment);
    expect(cubicBounds.x).toBe(0);
    expect(cubicBounds.width).toBe(120);
    expect(cubicBounds.y).toBeLessThanOrEqual(0);
    expect(cubicBounds.height).toBeGreaterThan(20);

    const path = createPathData([
      createSubPath([
        createPathAnchor(createPoint(0, 0), { outHandle: createPoint(40, 80) }),
        createPathAnchor(createPoint(120, 20), { inHandle: createPoint(80, -40) }),
      ]),
    ]);
    const pathBounds = getPathBounds(path, 10);
    expect(pathBounds).toEqual({
      x: cubicBounds.x - 5,
      y: cubicBounds.y - 5,
      width: cubicBounds.width + 10,
      height: cubicBounds.height + 10,
    });
  });

  it("captures strongly bent cubic extrema away from anchors", () => {
    const segment = {
      start: createPoint(60, 160),
      control1: createPoint(180, -220),
      control2: createPoint(240, 440),
      end: createPoint(320, 80),
    };

    const cubicBounds = getCubicBezierBounds(segment);
    const sampled = sampleCubicBounds(segment);

    expect(cubicBounds.x).toBeLessThanOrEqual(sampled.minX + 0.001);
    expect(cubicBounds.y).toBeLessThanOrEqual(sampled.minY + 0.001);
    expect(cubicBounds.x + cubicBounds.width).toBeGreaterThanOrEqual(sampled.maxX - 0.001);
    expect(cubicBounds.y + cubicBounds.height).toBeGreaterThanOrEqual(sampled.maxY - 0.001);
    expect(cubicBounds.y).toBeLessThan(Math.min(segment.start.y, segment.end.y));
    expect(cubicBounds.y + cubicBounds.height).toBeGreaterThan(Math.max(segment.start.y, segment.end.y));
  });

  it("approximates path length and nearest points", () => {
    const path = createPathData([
      createSubPath([
        createPathAnchor(createPoint(0, 0), { outHandle: createPoint(30, 0) }),
        createPathAnchor(createPoint(60, 0), { inHandle: createPoint(30, 0) }),
      ]),
    ]);

    const length = approximateCubicBezierLength({
      start: createPoint(0, 0),
      control1: createPoint(30, 0),
      control2: createPoint(30, 0),
      end: createPoint(60, 0),
    });
    expect(length).toBeCloseTo(60, 3);

    const nearest = getNearestPointOnPath(path, createPoint(20, 10));
    expect(nearest).not.toBeNull();
    expect(nearest?.point.y).toBeCloseTo(0, 3);
    expect(nearest?.point.x).toBeGreaterThan(0);
  });

  it("returns a point and tangent at a measured path distance", () => {
    const path = createPathData([
      createSubPath([
        createPathAnchor(createPoint(0, 0)),
        createPathAnchor(createPoint(100, 0)),
      ]),
    ]);

    const midpoint = getPointAtPathDistance(path, 50);

    expect(midpoint).not.toBeNull();
    expect(midpoint?.point.x).toBeCloseTo(50, 3);
    expect(midpoint?.point.y).toBeCloseTo(0, 3);
    expect(midpoint?.tangent.x).toBeGreaterThan(0);
    expect(Math.abs(midpoint?.tangent.y ?? 0)).toBeLessThan(0.001);
  });
});
