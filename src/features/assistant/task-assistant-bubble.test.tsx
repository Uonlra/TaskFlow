// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskAssistantBubble } from "./task-assistant-bubble";

const positionKey = "taskflow:assistant:bubble-position";
let width = 1000;
const mouse = { pointerId: 1, isPrimary: true, button: 0 };
const touch = { ...mouse, pointerId: 5, pointerType: "touch" };

beforeEach(() => {
  width = 1000;
  const entries = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => entries.set(key, value),
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(8, 8, width - 16, 784));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function showBubble() {
  const onOpen = vi.fn();
  const changed = vi.fn();
  const ref = createRef<HTMLButtonElement>();
  const view = render(<TaskAssistantBubble open={false} onOpen={onOpen} buttonRef={ref} onPositionChange={changed} />);
  const button = screen.getByRole("button", { name: "AI 助手" });
  Object.defineProperty(button, "setPointerCapture", { value: vi.fn() });
  return { button, onOpen, changed, view };
}

describe("task assistant bubble", () => {
  it("opens on a tap with small movements and with the keyboard", async () => {
    const user = userEvent.setup();
    const { button, onOpen } = showBubble();
    fireEvent.pointerDown(button, { ...touch, clientX: 950, clientY: 750 });
    fireEvent.pointerUp(button, { ...touch, clientX: 952, clientY: 752 });
    fireEvent.click(button, { detail: 1 });
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onOpen).toHaveBeenCalledTimes(2);
    expect(window.localStorage.getItem(positionKey)).toBeNull();
  });

  it("opens on the first touch after dragging even when the browser omits the click", () => {
    const { button, changed, onOpen } = showBubble();
    const origin = changed.mock.lastCall![0];
    fireEvent.pointerDown(button, { ...touch, clientX: origin.x, clientY: origin.y });
    fireEvent.pointerMove(button, { ...touch, clientX: 120, clientY: 210 });
    fireEvent.pointerUp(button, { ...touch, clientX: 120, clientY: 210 });
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.pointerDown(button, { ...touch, clientX: 120, clientY: 210 });
    fireEvent.pointerUp(button, { ...touch, clientX: 120, clientY: 210 });
    expect(onOpen).toHaveBeenCalledTimes(1);
    fireEvent.click(button, { detail: 1 });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("keeps a drag closed, restores its exact center after remount and clamps it on resize", () => {
    const { button, view, changed, onOpen } = showBubble();
    const origin = changed.mock.lastCall![0];
    fireEvent.pointerDown(button, { ...mouse, clientX: origin.x, clientY: origin.y });
    fireEvent.pointerMove(button, { ...mouse, clientX: 720, clientY: 500 });
    fireEvent.pointerUp(button, { ...mouse, clientX: 720, clientY: 500 });
    fireEvent.click(button, { detail: 1 });
    expect(onOpen).not.toHaveBeenCalled();
    expect(changed).toHaveBeenLastCalledWith({ x: 720, y: 500 });
    view.unmount();
    const restored = showBubble();
    expect(restored.changed).toHaveBeenLastCalledWith({ x: 720, y: 500 });
    width = 390;
    fireEvent(window, new Event("resize"));
    expect(restored.changed).toHaveBeenLastCalledWith({ x: 356, y: 500 });
    expect(restored.onOpen).not.toHaveBeenCalled();
  });

  it("rolls a cancelled touch back to its saved position and ignores secondary contacts", () => {
    window.localStorage.setItem(positionKey, JSON.stringify({ x: 100, y: 200 }));
    const { button, changed, onOpen } = showBubble();
    fireEvent.pointerDown(button, { ...touch, clientX: 100, clientY: 200 });
    fireEvent.pointerMove(button, { ...touch, clientX: -100, clientY: 100 });
    expect(button.style.left).toBe("26px");
    fireEvent.pointerUp(button, { ...touch, pointerId: 6, isPrimary: false, clientX: 400, clientY: 400 });
    fireEvent.pointerCancel(button, touch);
    fireEvent.click(button, { detail: 1 });
    expect(changed).toHaveBeenLastCalledWith({ x: 100, y: 200 });
    expect(onOpen).not.toHaveBeenCalled();
    expect(JSON.parse(window.localStorage.getItem(positionKey)!)).toEqual({ x: 100, y: 200 });
  });
});
