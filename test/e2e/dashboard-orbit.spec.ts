import { expect, test, type Locator, type Page } from "@playwright/test";
import { buildDashboardStats } from "../../src/features/tasks/utils/task-analytics";
import type { Task } from "../../src/features/tasks/types/task.types";

const samples = Array.from({ length: 9 }, (_, index): Task => ({
  id: `orbit-${index}`,
  title: index ? `核对第 ${index + 1} 项` : "整理用户访谈，补充需求分析和移动端交互说明",
  description: "检查计划内容",
  createdAt: "2025-01-03T10:00:00.000Z",
  priority: index % 2 ? "medium" : "high",
  status: index % 3 ? "todo" : "in_progress",
  tags: [],
}));

async function guest(page: Page, tasks: Task[]) {
  await page.route("**/api/auth/me", (route) => route.fulfill({ status: 401, json: {} }));
  await page.addInitScript((items) => sessionStorage.setItem("u-task-guest-tasks", JSON.stringify(items)), tasks);
}

async function openOrbit(page: Page, path = "/dashboard") {
  await page.goto(path);
  const orbit = page.getByRole("region", { name: "任务数据空间" });
  await orbit.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
  await expect(orbit).toBeInViewport();
  return orbit;
}

async function checkCards(orbit: Locator, count: number) {
  const cards = orbit.locator("[data-orbit-index]");
  const plane = orbit.getByRole("group", { name: "三维任务轨道" });
  await expect(cards).toHaveCount(count);
  await expect(plane).not.toHaveAttribute("data-moving", "");
  await expect(orbit.locator("[data-orbit-index]:visible")).toHaveCount(Math.min(count, 3));
  await expect(orbit.locator("[data-front]")).toHaveCount(1);
  await expect
    .poll(() =>
      plane.evaluate((el) => {
        const frame = el.getBoundingClientRect();
        const cover = el.querySelector<HTMLElement>("[data-front]")!;
        const face = cover.getBoundingClientRect();
        const visible = Array.from(el.querySelectorAll<HTMLElement>("[data-orbit-index]:not([data-back])"));
        const hit = (card: HTMLElement) => {
          const rect = card.getBoundingClientRect();
          // On phones the neighbouring covers intentionally extend past the edge.
          const left = Math.max(rect.left, frame.left),
            right = Math.min(rect.right, frame.right);
          return (
            right > left && card.contains(document.elementFromPoint((left + right) / 2, rect.top + rect.height / 2))
          );
        };
        return (
          face.left >= frame.left &&
          face.right <= frame.right &&
          face.top >= frame.top &&
          face.bottom <= frame.bottom &&
          visible.every((node) => {
            if (!hit(node)) return false;
            if (node === cover) return true;
            const other = node.getBoundingClientRect();
            return other.height < face.height && (other.right < face.left || other.left > face.right);
          })
        );
      }),
    )
    .toBe(true);
  await expect(orbit.getByRole("button", { name: "创建任务" })).toBeInViewport();
}

test("总览图表下方可以旋转、缩放、复位和打开下一组任务", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await guest(page, samples);
  const orbit = await openOrbit(page, "/dashboard?range=all");
  await expect(page.getByRole("heading", { name: "任务分布" })).toBeVisible();
  const plane = orbit.getByRole("group", { name: "三维任务轨道" });
  const first = orbit.locator('[data-orbit-index="0"]');
  await expect(first).toHaveAccessibleName(samples[0].title);
  await checkCards(orbit, 8);
  const box = (await plane.boundingBox())!;
  const initial = (await first.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height - 24);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.32, box.y + box.height - 75, { steps: 6 });
  await expect.poll(async () => (await first.boundingBox())!.x).toBeGreaterThan(initial.x + 100);
  await page.mouse.move(box.x + box.width * 0.65, box.y + box.height - 130, { steps: 6 });
  await page.mouse.up();
  await expect(plane).not.toHaveAttribute("data-moving", "");
  // Dragging browses without opening a preview. The nearest card snaps to the front.
  await expect(first).not.toHaveAttribute("data-front");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await checkCards(orbit, 8);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Shift");
  await expect(orbit.getByText("110%")).toBeVisible();
  await orbit.getByRole("button", { name: "重置视角" }).click();
  await expect(orbit.getByText("100%")).toBeVisible();
  await expect(first).toBeVisible();
  await expect.poll(async () => (await first.boundingBox())!.x).toBeCloseTo(initial.x, 0);
  await first.hover();
  await expect(orbit.locator(".orbit-tip:visible")).toContainText("速览");
  await expect(first).toHaveAccessibleName(samples[0].title);
  await orbit.getByRole("button", { name: "下一组任务" }).click();
  const ninth = orbit.getByRole("button", { name: samples[8].title });
  await ninth.click();
  const preview = page.getByRole("dialog", { name: samples[8].title });
  await expect(preview).toContainText("检查计划内容");
  await page.keyboard.press("Escape");
  await expect(ninth).toBeFocused();
  const description = ninth.locator(".orbit-tip");
  await expect(description).toBeHidden();
  await plane.focus();
  await page.keyboard.press("Tab");
  await expect(ninth).toBeFocused();
  await expect(description).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(description).toBeHidden();
  await ninth.press("Enter");
  await preview.getByRole("button", { name: "标记为完成", exact: true }).click();
  await expect(preview).not.toBeVisible();
  await expect(orbit.getByRole("group", { name: "任务分组" })).toHaveCount(0);
  await expect(first).toBeVisible();
  await expect(plane).toBeFocused();
  await plane.hover({ position: { x: 12, y: 50 } });
  const scrollTop = await page.evaluate(() => scrollY);
  await page.mouse.wheel(0, -100);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeLessThan(scrollTop);
  await expect(orbit.getByText("100%")).toBeVisible();
});

test("悬停只抬起卡面，选中后转到前景再打开对应速览，关闭后保留视角和焦点", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await guest(page, samples);
  const orbit = await openOrbit(page);
  const plane = orbit.getByRole("group", { name: "三维任务轨道" });
  const card = orbit.getByRole("button", { name: samples[1].title });
  const face = card.locator(".orbit-card");
  await expect(orbit).toHaveAttribute("data-paused", "false");
  await plane.press("+");
  await expect(plane).not.toHaveAttribute("data-moving", "");
  const initial = (await card.boundingBox())!;
  const top = await page.evaluate(() => scrollY);
  await card.hover();
  await expect(card.locator(".orbit-tip")).toBeVisible();
  expect((await face.boundingBox())!.y).toBeLessThan(initial.y - 2);
  expect((await card.boundingBox())!.y).toBeCloseTo(initial.y, 1);

  const start = await card.evaluate(async (node: HTMLButtonElement) => {
    node.click();
    await new Promise(requestAnimationFrame);
    return {
      selected: node.getAttribute("aria-pressed"),
      turning: !!node.closest("[data-focusing]"),
      dialog: !!document.querySelector('[role="dialog"]'),
    };
  });
  expect(start).toEqual({ selected: "true", turning: true, dialog: false });
  const preview = page.getByRole("dialog", { name: samples[1].title });
  await expect(preview).toContainText("检查计划内容");
  await expect(page.locator('[data-orbit-preview="animated"]')).toBeVisible();
  await expect(plane).not.toHaveAttribute("data-moving", "");
  await expect(orbit.getByText("110%")).toBeVisible();
  const front = (await card.boundingBox())!;
  const space = (await plane.boundingBox())!;
  expect(front.x + front.width / 2).toBeCloseTo(space.x + space.width / 2, 0);
  expect(front.x).toBeLessThan(initial.x - 100);
  await expect(card).toHaveAttribute("data-front");
  expect(front.height).toBeGreaterThan(initial.height);
  await expect
    .poll(async () => {
      const box = (await preview.boundingBox())!;
      return (
        Math.abs(box.x + box.width / 2 - space.x - space.width / 2) < 1 &&
        Math.abs(box.y + box.height / 2 - space.y - space.height / 2) < 10
      );
    })
    .toBe(true);
  await page.keyboard.press("Escape");
  await expect(card).toBeFocused();
  await expect(card).toHaveAttribute("aria-pressed", "true");
  await expect(card.locator(".orbit-tip")).toBeHidden();
  expect((await card.boundingBox())!.y).toBeCloseTo(front.y, 1);
  expect(await page.evaluate(() => scrollY)).toBeCloseTo(top, 0);
  await page.keyboard.press("Escape");
  await expect(card).toHaveAttribute("aria-pressed", "false");

  // Leave the pointer over a different task while navigating with Tab.
  const other = orbit.locator('[data-orbit-index="2"]');
  await other.hover();
  await expect(other.locator(".orbit-tip")).toBeVisible();
  await plane.focus();
  await page.keyboard.press("Tab");
  await expect(card.locator(".orbit-tip")).toBeVisible();
  await expect(other.locator(".orbit-tip")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(orbit.locator(".orbit-tip:visible")).toHaveCount(0);
});

test("仅露出封面时选中卡片会让前景进入视口，转动中改选只打开最后一项", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await guest(page, samples);
  const orbit = await openOrbit(page, "/dashboard?range=all");
  const plane = orbit.getByRole("group", { name: "三维任务轨道" });
  const first = orbit.locator('[data-orbit-index="7"]');
  const next = orbit.locator('[data-orbit-index="1"]');
  await expect(orbit).toHaveAttribute("data-paused", "false");
  await plane.evaluate((el) =>
    window.scrollBy({ top: el.getBoundingClientRect().top - innerHeight + 155, behavior: "instant" }),
  );
  await expect(first).toBeInViewport();
  await expect(first.locator(".orbit-meta")).not.toBeInViewport();
  await expect(orbit.locator('[data-orbit-index="4"]')).toBeHidden();
  await plane.evaluate(async (el) => {
    const cards = el.querySelectorAll<HTMLButtonElement>("[data-orbit-index]");
    cards[7].click();
    await new Promise(requestAnimationFrame);
    cards[1].click();
  });
  await expect(page.getByRole("dialog")).toHaveAccessibleName(samples[1].title);
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await expect(next).toHaveAttribute("aria-pressed", "true");
  await expect(next).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("Escape");
  await expect(next).toBeFocused();
  await checkCards(orbit, 8);
});

test("旋转时卡片在前后景间切换，缩放逐帧过渡，暂停后操作立即生效", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await guest(page, samples);
  const orbit = await openOrbit(page);
  await expect(orbit).toHaveAttribute("data-paused", "false");
  const plane = orbit.getByRole("group", { name: "三维任务轨道" });
  const first = orbit.locator('[data-orbit-index="0"]');
  const adjacent = orbit.locator('[data-orbit-index="1"]');
  const height = async (node: Locator) => (await node.boundingBox())!.height;
  const initial = await height(first);
  expect(initial).toBeGreaterThan(await height(adjacent));

  const widths = await plane.evaluate(async (element) => {
    const card = element.querySelector("[data-front]")!;
    const width = () => card.getBoundingClientRect().width;
    const history = [width()];
    element.dispatchEvent(new WheelEvent("wheel", { shiftKey: true, deltaY: -100, cancelable: true }));
    history.push(width());
    while (element.hasAttribute("data-moving") && history.length < 90) {
      await new Promise(requestAnimationFrame);
      history.push(width());
    }
    return history;
  });
  expect(widths[1]).toBe(widths[0]);
  expect(widths.at(-1)).toBeGreaterThan(widths[0]);
  expect(widths.some((width) => width > widths[0] && width < widths.at(-1)!)).toBe(true);
  expect(widths).toEqual([...widths].sort((a, b) => a - b));
  await expect(orbit.getByText("110%")).toBeVisible();
  await plane.focus();
  await page.keyboard.press("ArrowRight");
  await expect(plane).not.toHaveAttribute("data-moving", "");
  await expect(adjacent).toHaveAttribute("data-front");
  expect(await height(first)).toBeLessThan(await height(adjacent));
  await checkCards(orbit, 8);

  await orbit.getByRole("button", { name: "暂停轨道动画" }).click();
  await plane.press("Home");
  await expect(plane).not.toHaveAttribute("data-moving", "");
  expect(await height(first)).toBeCloseTo(initial, 2);
  await plane.press("-");
  expect(await height(first)).toBeLessThan(initial);
  await expect(orbit.getByText("90%")).toBeVisible();
});

test("双卡不会重复，缩放和切换后保持单个焦点，快速按回车打开目标任务", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 820 });
  await guest(page, samples.slice(0, 2));
  const orbit = await openOrbit(page);
  const plane = orbit.getByRole("group", { name: "三维任务轨道" });
  const front = orbit.locator("[data-front]");
  await checkCards(orbit, 2);
  await expect(front).toHaveAccessibleName(samples[0].title);
  await expect(front.locator(".orbit-description")).toHaveCSS("opacity", "1");
  await expect(orbit.locator("[data-orbit-index='1'] .orbit-description")).toHaveCSS("opacity", "0");
  await plane.press("ArrowRight");
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: samples[1].title });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(front).toHaveAccessibleName(samples[1].title);
  await expect(front).toBeFocused();
  await orbit.getByRole("button", { name: "上一项任务" }).click();
  await expect(front).toHaveAccessibleName(samples[0].title);
  await expect(orbit.locator("[aria-pressed=true]")).toHaveCount(0);
  await orbit.getByRole("button", { name: "放大" }).click();
  await checkCards(orbit, 2);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("新任务出现在第一组，离开视口后暂停动画，返回时保持用户选择", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 720 });
  await guest(page, samples);
  const orbit = await openOrbit(page, "/dashboard?range=all");
  await expect(orbit).toHaveAttribute("data-paused", "false");
  await orbit.getByRole("button", { name: "下一组任务" }).click();
  await orbit.getByRole("button", { name: "创建任务" }).click();
  const form = page.getByRole("dialog", { name: "记下一条新的任务" });
  await form.getByRole("textbox", { name: "任务名称" }).fill("归档发布材料");
  await form.getByRole("button", { name: "创建任务" }).click();
  await expect(form).not.toBeVisible();
  await expect(orbit.getByText("1 / 2")).toBeVisible();
  await expect(orbit.getByRole("button", { name: "归档发布材料" })).toBeVisible();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expect(orbit).toHaveAttribute("data-paused", "true");
  await orbit.scrollIntoViewIfNeeded();
  await expect(orbit).toHaveAttribute("data-paused", "false");
  await orbit.getByRole("button", { name: "暂停轨道动画" }).click();
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await orbit.scrollIntoViewIfNeeded();
  await expect(orbit).toHaveAttribute("data-paused", "true");
});

test("从卡片开始拖动不会误开速览，短距离点按仍然可用", async ({ page }) => {
  await guest(page, samples);
  const orbit = await openOrbit(page);
  const card = orbit.getByRole("button", { name: samples[0].title });
  const before = (await card.boundingBox())!;
  await card.hover();
  await page.mouse.down();
  await page.mouse.move(before.x + before.width / 2 + 214, before.y + before.height / 2 + 12, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(async () => (await card.boundingBox())!.x).toBeGreaterThan(before.x + 50);
  await expect(orbit.locator("[data-moving]")).toHaveCount(0);
  await card.hover();
  const after = (await card.boundingBox())!;
  await page.mouse.down();
  await page.mouse.move(after.x + after.width / 2 + 2, after.y + after.height / 2);
  await page.mouse.up();
  await expect(page.getByRole("dialog", { name: samples[0].title })).toBeVisible();
});

test.describe("窄屏任务空间", () => {
  test.use({ viewport: { width: 320, height: 740 }, hasTouch: true });
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  test("触屏创建第一项任务，查看后仍可返回轨道", async ({ page }) => {
    await guest(page, []);
    const orbit = await openOrbit(page);
    await expect(orbit.getByText("示例预览")).toBeVisible();
    await expect(orbit.getByRole("button", { name: "暂停轨道动画" })).toHaveCount(0);
    await orbit.getByRole("button", { name: "创建任务" }).tap();
    const form = page.getByRole("dialog", { name: "记下一条新的任务" });
    await form.getByRole("textbox", { name: "任务名称" }).fill("确认演示时间");
    await form.getByRole("button", { name: "创建任务" }).tap();
    await expect(form).not.toBeVisible();
    await expect(orbit.getByText("示例预览")).toHaveCount(0);
    const task = orbit.getByRole("button", { name: "确认演示时间" });
    await task.tap();
    await expect(page.locator('[data-orbit-preview="static"]')).toBeVisible();
    await expect(task).toHaveAttribute("aria-pressed", "true");
    await expect(orbit.locator("[data-moving]")).toHaveCount(0);
    expect(await task.evaluate((node) => Number(getComputedStyle(node).getPropertyValue("--orbit-depth")))).toBe(1);
    await expect(page.getByRole("dialog")).toHaveCSS("animation-name", "none");
    await page.getByRole("button", { name: "关闭任务查看" }).tap();
    await expect(task).toBeVisible();
  });

  test("手机上仅前景显示正文，反向越过首张后仍可点按速览", async ({ page }) => {
    await guest(page, samples.slice(0, 4));
    const orbit = await openOrbit(page);
    await orbit.getByRole("button", { name: "上一项任务" }).tap();
    const front = orbit.locator("[data-front]");
    await expect(front).toHaveAccessibleName(samples[3].title);
    await expect(front.locator(".orbit-description")).toHaveCSS("opacity", "1");
    const visible = await orbit.locator("[data-orbit-index]:visible").evaluateAll((cards) =>
      cards.map((card) => {
        const rect = card.getBoundingClientRect();
        const copy = card.querySelector(".orbit-title")!.getBoundingClientRect();
        return copy.top < rect.bottom && copy.bottom > rect.top;
      }),
    );
    expect(visible.filter(Boolean)).toHaveLength(1);
    await front.tap();
    await expect(page.getByRole("dialog", { name: samples[3].title })).toBeVisible();
  });

  test("很长的任务标题仍能读完，正文和底部操作保留可见空间", async ({ page }) => {
    const title = "梳理移动端交互方案与验收清单".repeat(20);
    await guest(page, [{ ...samples[0], title }]);
    const orbit = await openOrbit(page);
    await orbit.getByRole("button", { name: title }).tap();
    const preview = page.getByRole("dialog", { name: title });
    await expect(preview.getByText("检查计划内容")).toBeInViewport();
    await expect(preview.getByRole("button", { name: "标记为完成" })).toBeInViewport({ ratio: 0.99 });
    const heading = preview.getByRole("heading", { name: title });
    expect(
      await heading.evaluate(
        (node) => node.scrollHeight > node.clientHeight && getComputedStyle(node).overflowY === "auto",
      ),
    ).toBe(true);
  });

  test("旋转和调整窗口后任务、创建入口互不遮挡", async ({ page }) => {
    await guest(page, samples);
    const orbit = await openOrbit(page);
    const plane = orbit.getByRole("group", { name: "三维任务轨道" });
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await orbit.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
      const count = width < 480 ? 4 : width < 960 ? 6 : 8;
      await checkCards(orbit, count);
      await plane.press("ArrowRight");
      await plane.press("ArrowDown");
      await plane.press("-");
      await checkCards(orbit, count);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
  });
});

test("直接打开账号总览时，任务空间按需读取跨日期任务，失败可重试", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route("**/api/auth/me", (route) =>
    route.fulfill({
      json: {
        user: { id: "orbit-user", name: "Orbit", email: "orbit@example.com", emailVerified: true },
        profile: null,
        session: null,
      },
    }),
  );
  await page.route("**/api/dashboard/summary**", (route) =>
    route.fulfill({
      json: {
        stats: buildDashboardStats([]),
        hasAnyTasks: true,
      },
    }),
  );
  let fail = true;
  await page.route("**/api/tasks?**", (route) => {
    const params = new URL(route.request().url()).searchParams;
    const current = Number(params.get("page"));
    const limit = Number(params.get("limit"));
    if (fail) {
      fail = false;
      return route.fulfill({ status: 503, json: { message: "稍后重试" } });
    }
    return route.fulfill({
      json: {
        tasks: samples.slice((current - 1) * limit, current * limit),
        page: current,
        pageSize: limit,
        total: samples.length,
      },
    });
  });
  const orbit = await openOrbit(page);
  await expect(orbit.getByRole("alert")).toContainText("未能加载任务");
  await orbit.getByRole("button", { name: "重试" }).click();
  await expect(orbit.getByRole("button", { name: samples[0].title })).toBeVisible();
  fail = true;
  await orbit.getByRole("button", { name: "下一组任务" }).click();
  await expect(orbit.getByRole("alert")).toContainText("未能加载任务");
  await expect(orbit.getByRole("button", { name: samples[0].title })).toHaveCount(0);
  await orbit.getByRole("button", { name: "上一组任务" }).click();
  await expect(orbit.getByRole("button", { name: samples[0].title })).toBeVisible();
  await orbit.getByRole("button", { name: "下一组任务" }).click();
  await expect(orbit.getByRole("button", { name: samples[8].title })).toBeVisible();
  await expect(orbit.getByText("2 / 2")).toBeVisible();
});
