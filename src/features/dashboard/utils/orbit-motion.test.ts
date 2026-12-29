import { describe, expect, it } from "vitest";

import { initialOrbitView } from "./orbit-layout";
import {
  advanceOrbit,
  createOrbitMotion,
  focusOrbit,
  placeOrbit,
  releaseOrbit,
  resetOrbit,
  settleOrbit,
  steerOrbit,
  trackTurn,
} from "./orbit-motion";

describe("任务轨道镜头", () => {
  it.each([
    [1070, 10, 20],
    [-1070, -10, -20],
    [175, -175, 10],
    [-175, 175, -10],
  ])("从 %i 度转向 %i 度走最短路线，同时保留缩放和俯仰角", (start, destination, distance) => {
    const motion = createOrbitMotion();
    placeOrbit(motion, { rotation: start, tilt: -0.6 });
    steerOrbit(motion, { zoom: 15 });
    settleOrbit(motion);
    focusOrbit(motion, destination);
    expect(motion.target.rotation - motion.view.rotation).toBeCloseTo(distance);
    expect(advanceOrbit(motion, 80)).toBe(true);
    expect(Math.abs(motion.view.rotation - destination)).toBeLessThan(Math.abs(distance));
    expect(advanceOrbit(motion, 500)).toBe(false);
    expect(motion.view).toEqual({ rotation: destination, tilt: -0.6, zoom: 115 });
    focusOrbit(motion, destination);
    expect(advanceOrbit(motion, 0)).toBe(false);
  });

  it("连续缩放按目标累积，从当前速度接续，反向输入也不会越界", () => {
    const motion = createOrbitMotion();
    steerOrbit(motion, { zoom: 10 });
    expect(motion.view.zoom).toBe(100);
    expect(advanceOrbit(motion, 32)).toBe(true);
    const middle = motion.view.zoom;
    expect(middle).toBeGreaterThan(100);
    expect(middle).toBeLessThan(110);
    steerOrbit(motion, { zoom: 15 });
    expect(motion.target.zoom).toBe(120);
    expect(motion.view.zoom).toBe(middle);
    advanceOrbit(motion, 32);
    expect(motion.view.zoom).toBeGreaterThan(middle);
    steerOrbit(motion, { zoom: -45 });
    for (let frame = 0; frame < 24; frame++) {
      const before = motion.view.zoom;
      advanceOrbit(motion, 16);
      expect(motion.view.zoom).toBeLessThanOrEqual(before);
      expect(motion.view.zoom).toBeGreaterThanOrEqual(80);
    }
    expect(motion.view.zoom).toBe(80);
    expect(advanceOrbit(motion, 16)).toBe(false);
  });

  it("高低刷新率在相同时间内到达同一位置", () => {
    const move = (fps: number) => {
      const motion = createOrbitMotion();
      steerOrbit(motion, { rotation: 30, tilt: -0.5, zoom: 15 });
      for (let i = 0; i < fps / 10; i++) advanceOrbit(motion, 1000 / fps);
      return motion.view;
    };
    const reference = move(30);
    for (const fps of [60, 90, 120]) {
      const view = move(fps);
      expect(view.rotation).toBeCloseTo(reference.rotation, 8);
      expect(view.tilt).toBeCloseTo(reference.tilt, 8);
      expect(view.zoom).toBeCloseTo(reference.zoom, 8);
    }
  });

  it("松手后滑行逐渐衰减，快速甩动不会跳过下一个任务", () => {
    const motion = createOrbitMotion();
    const speed = { rotation: 0, tilt: 0 };
    trackTurn(speed, { rotation: 32, tilt: 0.8 }, 16);
    placeOrbit(motion, { rotation: 32, tilt: 0.99 });
    releaseOrbit(motion, speed, 4, 8);
    expect(motion.target.rotation).toBe(45);
    expect(motion.target.tilt).toBe(1);
    let distance = Infinity;
    for (let i = 0; i < 10; i++) {
      const before = motion.view.rotation;
      advanceOrbit(motion, 32);
      const step = motion.view.rotation - before;
      expect(step).toBeGreaterThan(0);
      expect(step).toBeLessThan(distance);
      distance = step;
    }
    expect(advanceOrbit(motion, 240)).toBe(false);
    expect(motion.view).toEqual(motion.target);
  });

  it("停住再松手没有惯性，重新抓住轨道会立即停止旋转", () => {
    const motion = createOrbitMotion();
    const speed = { rotation: -220, tilt: 3 };
    releaseOrbit(motion, speed, 120, 8);
    expect(advanceOrbit(motion, 16)).toBe(false);
    expect(motion.view).toEqual(initialOrbitView);
    placeOrbit(motion, { rotation: -14, tilt: 0 });
    releaseOrbit(motion, speed, 0, 8);
    advanceOrbit(motion, 60);
    const current = { ...motion.view };
    expect(current.rotation).toBeLessThan(0);
    placeOrbit(motion, current);
    expect(advanceOrbit(motion, 300)).toBe(false);
    expect(motion.view).toEqual(current);
  });

  it.each([3, 4, 6, 8])("%i 项任务时短甩切换一张，停住后释放则吸附到最近的任务", (count) => {
    const motion = createOrbitMotion();
    const step = 360 / count;
    const speed = { rotation: -step * 9, tilt: 0 };
    placeOrbit(motion, { rotation: -step * 0.2, tilt: 0 });
    releaseOrbit(motion, speed, 0, count);
    expect(motion.target.rotation).toBeCloseTo(-step);
    releaseOrbit(motion, speed, 150, count);
    expect(motion.target.rotation).toBeCloseTo(0);
  });

  it("半圈复位有足够的过渡时间，途中可按方向键接管镜头", () => {
    const motion = createOrbitMotion();
    placeOrbit(motion, { rotation: 180, tilt: 0.5 });
    resetOrbit(motion);
    advanceOrbit(motion, 300);
    const current = motion.view.rotation;
    expect(current).toBeGreaterThan(90);
    expect(current).toBeLessThan(120);
    steerOrbit(motion, { rotation: 15 });
    expect(motion.view.rotation).toBe(current);
    expect(advanceOrbit(motion, 500)).toBe(false);
    expect(motion.view.rotation).toBeCloseTo(current + 15);
  });

  it("反向按键立即接管滑行方向，缩放不受影响", () => {
    const motion = createOrbitMotion();
    placeOrbit(motion, { rotation: 9, tilt: 0 });
    steerOrbit(motion, { zoom: 10 });
    releaseOrbit(motion, { rotation: 600, tilt: 0 }, 0, 8);
    advanceOrbit(motion, 10);
    const current = motion.view.rotation;
    steerOrbit(motion, { rotation: -15 });
    advanceOrbit(motion, 16);
    expect(motion.view.rotation).toBeLessThan(current);
    expect(advanceOrbit(motion, 500)).toBe(false);
    expect(motion.view.rotation).toBeCloseTo(current - 15);
    expect(motion.view.zoom).toBe(110);
  });

  it.each([1095, -1095, 1065, -1065])("从 %i 度沿最短弧复位，并准确结束动画", (rotation) => {
    const motion = createOrbitMotion();
    placeOrbit(motion, { rotation, tilt: 1 });
    steerOrbit(motion, { zoom: 20 });
    settleOrbit(motion);
    resetOrbit(motion);
    expect(Math.abs(motion.view.rotation)).toBe(15);
    const direction = Math.sign(motion.view.rotation);
    expect(advanceOrbit(motion, 50)).toBe(true);
    expect(Math.sign(motion.view.rotation)).toBe(direction);
    expect(Math.abs(motion.view.rotation)).toBeLessThan(15);
    expect(advanceOrbit(motion, 600)).toBe(false);
    expect(motion.view).toEqual(initialOrbitView);
  });
});
