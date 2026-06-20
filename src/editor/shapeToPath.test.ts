import { describe, expect, it } from "vitest";
import { createShapeLayer } from "./documents";
import { convertShapeLayerToPathLayer } from "./layers";
import { createPathDataFromShapeLayer } from "./shapeToPath";
import type { Layer } from "./types";

describe("shapeToPath", () => {
  it("creates a closed rectangle path with rounded-corner anchors", () => {
    const layer = createShapeLayer("Card", "rectangle", 24, 18);
    layer.shapeData.width = 120;
    layer.shapeData.height = 80;
    layer.shapeData.cornerRadius = 16;

    const path = createPathDataFromShapeLayer(layer);

    expect(path.subPaths).toHaveLength(1);
    expect(path.subPaths[0]?.closed).toBe(true);
    expect(path.subPaths[0]?.anchors).toHaveLength(8);
  });

  it("creates a closed ellipse path and an open line path", () => {
    const ellipse = createShapeLayer("Ellipse", "ellipse", 10, 20);
    const ellipsePath = createPathDataFromShapeLayer(ellipse);
    expect(ellipsePath.subPaths[0]?.closed).toBe(true);
    expect(ellipsePath.subPaths[0]?.anchors).toHaveLength(4);

    const line = createShapeLayer("Line", "line", 10, 20);
    const linePath = createPathDataFromShapeLayer(line);
    expect(linePath.subPaths[0]?.closed).toBe(false);
    expect(linePath.subPaths[0]?.anchors).toHaveLength(2);
  });

  it("replaces a shape layer with an editable path layer", () => {
    const shape = createShapeLayer("Badge", "rectangle", 30, 40);
    const layers: Layer[] = [shape];

    const converted = convertShapeLayerToPathLayer(layers, shape.id);

    expect(converted?.type).toBe("path");
    expect(layers[0]?.type).toBe("path");
    expect(layers[0]?.id).toBe(shape.id);
    expect(layers[0]?.name).toBe("Badge");
    expect(layers[0]?.canvas.width).toBeGreaterThan(0);
    expect(layers[0]?.canvas.height).toBeGreaterThan(0);
  });
});
