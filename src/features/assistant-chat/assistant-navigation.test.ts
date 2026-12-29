import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  assistantReturnQuery,
  readAssistantReturnHref,
  settingsLinkForThread,
  takeSettingsReturn,
} from "./assistant-navigation";
import { assistantComposerStorage } from "./composer-storage";

describe("assistant settings return", () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps the thread private, records it only on navigation and consumes it once for the same account", () => {
    const link = settingsLinkForThread("account-a", "private-thread", "task-1");
    expect(link.href).not.toContain("private-thread");
    const target = new URL(link.href, "https://example.test").searchParams.get(assistantReturnQuery);
    expect(readAssistantReturnHref(target)).toBe("/assistant?task=task-1");
    expect(takeSettingsReturn("account-a", "task-1")).toBeUndefined();
    link.onNavigate();
    expect(takeSettingsReturn("account-b", "task-1")).toBeUndefined();
    expect(takeSettingsReturn("account-a", "task-1")).toBe("private-thread");
    expect(takeSettingsReturn("account-a", "task-1")).toBeUndefined();
  });

  it("rejects a changed task, an expired hint or unreadable tab storage", () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(1_000);
    settingsLinkForThread("a", "thread", "work").onNavigate();
    expect(takeSettingsReturn("a", "other")).toBeUndefined();
    expect(takeSettingsReturn("a", "work")).toBeUndefined();
    settingsLinkForThread("a", "thread").onNavigate();
    now.mockReturnValue(1_000 + 30 * 60_000);
    expect(takeSettingsReturn("a")).toBeUndefined();
    assistantComposerStorage("a").write("settings-return", "{");
    expect(takeSettingsReturn("a")).toBeUndefined();
    expect(assistantComposerStorage("a").read("settings-return")).toBe("");
    vi.stubGlobal("sessionStorage", undefined);
    settingsLinkForThread("a", "thread").onNavigate();
    expect(takeSettingsReturn("a")).toBeUndefined();
  });

  it("only accepts direct assistant links with at most one valid task", () => {
    expect(readAssistantReturnHref("/assistant")).toBe("/assistant");
    for (const target of [
      "//other.example",
      "/assistant?task=one&task=two",
      "/assistant?task=../bad",
      "/assistant?resume=abc",
    ]) {
      expect(readAssistantReturnHref(target)).toBeUndefined();
    }
  });
});
