"use client";
import { useEffect, useState } from "react";
import { getDesktopBridge, type DesktopShortcutState } from "@/shared/lib/desktop/bridge";
import { useDesktopRuntime } from "@/shared/hooks/use-desktop-runtime";

export function DesktopShortcutsPanel() {
  const desktop = useDesktopRuntime();
  const [state, setState] = useState<DesktopShortcutState>();
  const [shortcut, setShortcut] = useState("Ctrl+Alt+N");
  const [enabled, setEnabled] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void getDesktopBridge()
      ?.shortcuts?.get()
      .then((value) => {
        if (active) {
          setState(value);
          setShortcut(value.shortcut);
          setEnabled(value.enabled);
        }
      })
      .catch(() => {
        if (active) setError("无法读取快捷键设置。");
      });
    return () => {
      active = false;
    };
  }, []);
  if (!desktop || !getDesktopBridge()?.shortcuts) return null;
  return (
    <section className="settings-card" aria-label="快速记录快捷键" data-auth-gate-bypass>
      <h2>快速记录</h2>
      <form
        onSubmit={async (event) => {
          event.preventDefault();
          setSaving(true);
          setError("");
          try {
            const next = await getDesktopBridge()!.shortcuts!.set({ shortcut, enabled });
            setState(next);
          } catch (cause) {
            setError(cause instanceof Error ? cause.message : "无法保存快捷键设置。");
          } finally {
            setSaving(false);
          }
        }}
      >
        <div className="settings-row">
          <div>
            <h3>全局快捷键</h3>
            <p>应用运行时，可在其他窗口中唤起任务记录框。</p>
          </div>
          <label className="settings-actions">
            <input
              type="checkbox"
              checked={enabled}
              disabled={saving || !state}
              onChange={(event) => setEnabled(event.target.checked)}
            />
            启用全局快捷键
          </label>
        </div>
        <div className="settings-row">
          <div>
            <h3>
              <label htmlFor="settings-shortcut">按键组合</label>
            </h3>
            <p id="shortcut-help">使用 Ctrl 或 Alt 搭配字母或数字，例如 Ctrl+Alt+N。</p>
          </div>
          <div className="settings-actions">
            <input
              id="settings-shortcut"
              type="text"
              value={shortcut}
              disabled={saving || !state || !enabled}
              onChange={(event) => setShortcut(event.target.value)}
              aria-describedby="shortcut-help"
            />
            <button
              type="submit"
              className="settings-button"
              disabled={
                saving ||
                !state ||
                (state.enabled === enabled && state.shortcut === shortcut && !(state.enabled && !state.registered))
              }
            >
              {saving ? "保存中…" : "保存快捷键"}
            </button>
          </div>
        </div>
        <p className="settings-note" role="status">
          {state?.message}
          {state?.registered ? ` · 当前快捷键：${state.shortcut}` : ""}
        </p>
        {error && (
          <p className="settings-note" role="alert">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}
