import { describe, expect, it } from "vitest";

import { initialOrbitView, orbitCapacity, orbitFrontRotation, orbitIndex, orbitLayout } from "./orbit-layout";

describe("焦点画廊透视", () => {
  it.each([248, 286, 356, 619, 620, 734, 839, 840, 1142, 1280])(
    "在 %ipx 下任意任务都能转到前景，侧卡与前景始终有间隙",
    (width) => {
      const size = { width, height: width < 620 ? 394 : 432 };
      for (let count = 1; count <= orbitCapacity(width); count++) {
        for (let index = 0; index < count; index++) {
          for (const zoom of [80, 100, 120]) {
            const rotation = orbitFrontRotation(count, index);
            const { front, nodes, cardWidth, perspective } = orbitLayout(size, count, { rotation, tilt: 0, zoom });
            const main = nodes[index];
            expect(front).toBe(index);
            expect(main.yaw).toBeCloseTo(0);
            expect(main.depth).toBeCloseTo(1);
            expect(main.scale).toBeCloseTo(zoom / 100);
            if (count !== 2 || width < 620) expect(main.x).toBeCloseTo(0);
            const half = (main.scale * cardWidth) / 2;
            expect(Math.abs(main.x) + half).toBeLessThan(width / 2);
            const visible = nodes.filter((n) => n.opacity > 0);
            expect(visible).toHaveLength(Math.min(3, count));
            for (const side of visible) {
              if (side === main) continue;
              expect(side.scale).toBeLessThan(main.scale);
              expect(side.z).toBeLessThan(0);
              const angle = (Math.abs(side.yaw) * Math.PI) / 180;
              const radius = (side.scale * cardWidth) / 2;
              const edge =
                (Math.abs(side.x) - radius * Math.cos(angle)) / (1 - (side.z + radius * Math.sin(angle)) / perspective);
              expect(edge - Math.sign(side.x) * main.x - half).toBeGreaterThan(6);
              if (width >= 620) {
                const far =
                  (Math.abs(side.x) + radius * Math.cos(angle)) /
                  (1 - (side.z - radius * Math.sin(angle)) / perspective);
                expect(far).toBeLessThan(width / 2);
              }
            }
          }
        }
      }
    },
  );

  it("循环切换只让退到画面外的卡片换边，避免穿过前景", () => {
    const size = { width: 1100, height: 428 };
    for (const count of [3, 4, 5, 6, 7, 8]) {
      const project = (rotation: number) => orbitLayout(size, count, { ...initialOrbitView, rotation, tilt: 0.6 });
      const before = project(-720 + 0.01);
      const after = project(-720 - 0.01);
      expect(orbitIndex(count, 360 / count)).toBe(count - 1);
      expect(orbitIndex(count, -360 / count)).toBe(1);
      for (let i = 0; i < count; i++) {
        const a = before.nodes[i],
          b = after.nodes[i];
        if (Math.max(a.opacity, b.opacity) > 0.001) expect(Math.abs(a.x - b.x)).toBeLessThan(1);
        expect(Math.abs(a.opacity - b.opacity)).toBeLessThan(0.001);
      }
      const halfway = project(-180 / count);
      expect(halfway.nodes[0].x).toBeCloseTo(-halfway.nodes[1].x);
      expect(halfway.nodes[0].scale).toBeCloseTo(halfway.nodes[1].scale);
    }
  });

  it("空工作区不产生占位卡片，双卡布局镜像对称", () => {
    const size = { width: 1040, height: 432 };
    expect(orbitLayout(size, 0, initialOrbitView).nodes).toEqual([]);
    const a = orbitLayout(size, 2, initialOrbitView);
    const b = orbitLayout(size, 2, { ...initialOrbitView, rotation: -180 });
    expect(a.nodes[0].x).toBeLessThan(0);
    expect(a.nodes[0].x).toBeCloseTo(-b.nodes[1].x);
    expect(a.nodes[1].x).toBeCloseTo(-b.nodes[0].x);
  });
});
