"use client";

import { useLayoutEffect, useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
const storageKey = "u-task-settings";
const themeChanged = "taskflow:theme-changed";

function storedSettings(): Record<string, unknown> {
  const raw = window.localStorage.getItem(storageKey);
  if (!raw) return {};
  try {
    const data: unknown = JSON.parse(raw);
    return data !== null && typeof data === "object" && !Array.isArray(data) ? { ...data } : {};
  } catch {
    return {};
  }
}

function applyTheme(theme: Theme) {
  if (document.documentElement.dataset.theme === theme) return;
  document.documentElement.dataset.theme = theme;
  window.dispatchEvent(new Event(themeChanged));
}

export function saveTheme(theme: Theme) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify({ ...storedSettings(), darkMode: theme === "dark" }));
  } catch {
    applyTheme(theme);
    return false;
  }
  applyTheme(theme);
  return true;
}

export function useRestoreTheme() {
  useLayoutEffect(() => {
    function restore() {
      try {
        applyTheme(storedSettings().darkMode === true ? "dark" : "light");
      } catch {
        // Storage can be disabled. Keep the theme active in this window.
      }
    }
    function onStorage(event: StorageEvent) {
      if (event.key === storageKey || event.key === null) restore();
    }
    restore();
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
}

function subscribe(onChange: () => void) {
  window.addEventListener(themeChanged, onChange);
  return () => window.removeEventListener(themeChanged, onChange);
}

function readTheme(): Theme {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

export function useTheme(): Theme {
  return useSyncExternalStore(subscribe, readTheme, () => "light" as const);
}
