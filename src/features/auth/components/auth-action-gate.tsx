"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useAuth } from "@/features/auth/providers/auth-provider";

export function AuthActionGateProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const gateRef = useRef<HTMLDivElement | null>(null);
  const [encodedReturnTo, setEncodedReturnTo] = useState<string | null>(null);

  useEffect(() => {
    const gate = gateRef.current;
    if (!gate || isAuthenticated) return;

    function handleClickCapture(event: MouseEvent) {
      const target = event.target;
      if (
        !(target instanceof HTMLElement) ||
        target.closest("[data-auth-gate-bypass]") ||
        !target.closest("[data-auth-required]")
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setEncodedReturnTo(encodeURIComponent(window.location.pathname + window.location.search));
    }

    gate.addEventListener("click", handleClickCapture, true);
    return () => gate.removeEventListener("click", handleClickCapture, true);
  }, [isAuthenticated]);

  return (
    <div ref={gateRef}>
      {children}
      {encodedReturnTo !== null ? (
        <div className="auth-action-gate__backdrop" role="presentation">
          <section
            className="auth-action-gate__dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-action-gate-title"
            data-auth-gate-bypass
          >
            <button
              type="button"
              className="auth-action-gate__close"
              aria-label="关闭登录提醒"
              onClick={() => setEncodedReturnTo(null)}
            >
              ×
            </button>
            <p>访客浏览</p>
            <h2 id="auth-action-gate-title">登录后即可使用此功能</h2>
            <span>登录后会回到当前页面，继续刚才的操作。</span>
            <div>
              <Link href={`/login?next=${encodedReturnTo}`}>登录并继续</Link>
              <Link href={`/register?next=${encodedReturnTo}`} className="auth-action-gate__secondary">
                创建账号
              </Link>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
