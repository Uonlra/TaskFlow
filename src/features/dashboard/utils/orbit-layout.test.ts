import { describe, expect, it } from "vitest";

import { initialOrbitView, orbitCapacity, orbitFrontRotation, orbitLayout } from "./orbit-layout";

describe("orbitLayout", () => {
  it.each([248, 286, 356, 619, 620, 839, 840, 1142, 1280])(
    "在 %ipx 旋转时，节点始终可见且避开中心和相邻任务",
    (width) => {
      const size = { width, height: width < 620 ? 354 : 432 };
      let minClearance = Infinity;
      for (let count = 1; count <= orbitCapacity(width); count++) {
        for (const zoom of [80, 100, 120]) {
          for (const tilt of [-1, 0, 1]) {
            for (let rotation = 0; rotation < 360; rotation += 5) {
              const layout = orbitLayout(size, count, { rotation, tilt, zoom });
              const boxes = [{ x: 0, y: layout.hubY, width: layout.hubWidth, height: layout.hubHeight }];
              for (const { x, y, maxWidth, scale } of layout.nodes) {
                const height = layout.nodeHeight * scale;
                minClearance = Math.min(
                  minClearance,
                  maxWidth,
                  (width - maxWidth) / 2 - Math.abs(x),
                  (size.height - height) / 2 - Math.abs(y),
                );
                for (const other of boxes) {
                  const gapX = Math.abs(x - other.x) - (maxWidth + other.width) / 2;
                  const gapY = Math.abs(y - other.y) - (height + other.height) / 2;
                  minClearance = Math.min(minClearance, Math.max(gapX, gapY));
                }
                boxes.push({ x, y, width: maxWidth, height });
              }
            }
          }
        }
      }
      expect(minClearance).toBeGreaterThanOrEqual(10 - 1e-6);
    },
  );

  it.each([286, 619, 620, 839, 840, 1142])("在 %ipx 选中任意分组中的卡片都能对齐前景中心", (width) => {
    const size = { width, height: width < 620 ? 354 : 432 };
    for (let count = 1; count <= orbitCapacity(width); count++) {
      for (let index = 0; index < count; index++) {
        const rotation = orbitFrontRotation(width, count, index);
        const { nodes, ry } = orbitLayout(size, count, { rotation, tilt: -0.7, zoom: 115 });
        expect(nodes[index].x).toBeCloseTo(0, 6);
        expect(nodes[index].y).toBeCloseTo(ry, 6);
        expect(nodes[index].depth).toBeCloseTo(1, 6);
        expect(nodes[index].scale).toBe(Math.max(...nodes.map((node) => node.scale)));
      }
    }
  });

  it("旋转一周回到原点，半周切换前后景", () => {
    const position = (rotation: number) =>
      orbitLayout({ width: 1040, height: 432 }, 8, { ...initialOrbitView, rotation }).nodes[0];
    expect(position(360)).toMatchObject({ x: position(0).x, y: position(0).y });
    expect(position(180).depth).toBeGreaterThan(0);
    expect(position(0).depth).toBeLessThan(0);
    expect(position(180).scale).toBeGreaterThan(position(0).scale);
  });

  it("沿轨道连续移动，近景的移动速度大于远景", () => {
    const point = (rotation: number) =>
      orbitLayout({ width: 1040, height: 432 }, 1, { ...initialOrbitView, rotation }).nodes[0];
    const near = Math.abs(point(180.05).x - point(180).x);
    const far = Math.abs(point(0.05).x - point(0).x);
    expect(far).toBeGreaterThan(0);
    expect(near).toBeGreaterThan(far);
    expect(near).toBeLessThan(1);
  });

  it.each([286, 620, 840, 1142])("在 %ipx 缩放时，台面与内外轨道遵循同一透视方向", (width) => {
    const size = { width, height: width < 620 ? 354 : 432 };
    const views = [80, 100, 120].map((zoom) => orbitLayout(size, orbitCapacity(width), { ...initialOrbitView, zoom }));
    for (const [index, view] of views.entries()) {
      expect(view.disc.offset).toBeLessThan(view.inner.offset);
      expect(view.inner.offset).toBeLessThan(0);
      expect(view.outer.offset).toBeGreaterThan(0);
      expect(view.hubY).toBeCloseTo(view.lift + view.ry * view.disc.offset, 6);
      if (!index) continue;
      const previous = views[index - 1];
      expect(view.rx).toBeGreaterThan(previous.rx);
      expect(view.ry).toBeGreaterThan(previous.ry);
      expect(view.nodes[0].scale).toBeGreaterThan(previous.nodes[0].scale);
      expect(view.disc.width * view.rx).toBeGreaterThan(previous.disc.width * previous.rx);
    }
  });
});
