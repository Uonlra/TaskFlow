import { Bot } from "lucide-react";
import { useId } from "react";

import styles from "./assistant-start.module.css";

export function AssistantMark({ size }: { size: number }) {
  return <Bot aria-hidden="true" className={styles.mark} size={size} strokeWidth={1.8} />;
}

export function AssistantWelcomeMark() {
  const id = useId();
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      className={`${styles.mark} ${styles.illustration}`}
      viewBox="0 0 224 80"
      preserveAspectRatio="xMidYMid slice"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <linearGradient id={id} x1="0" x2=".8" y1="0" y2="1">
          <stop stopColor="#7198ff" />
          <stop offset="1" stopColor="#345ee2" />
        </linearGradient>
      </defs>
      <g stroke="currentColor" strokeDasharray="2 5" opacity=".42">
        <path d="M50 32C70 32 64 51 87 51M137 34C161 34 154 52 175 52" />
      </g>
      <g transform="rotate(-12 36 30)">
        <rect x="20" y="15" width="32" height="28" rx="8" fill="var(--paper)" stroke="var(--line)" />
        <path d="m28 29 5 5 10-11" stroke="#27ad97" strokeWidth="3" />
      </g>
      <g transform="rotate(12 188 48)">
        <rect x="171" y="34" width="34" height="30" rx="8" fill="var(--paper)" stroke="var(--line)" />
        <path d="M181 45h14m-14 8h9" stroke="#e89a3f" strokeWidth="3" />
      </g>
      <path d="M65 9v8m-4-4h8m78 48v7m-3.5-3.5h7" stroke="currentColor" opacity=".55" />
      <circle cx="163" cy="18" r="2.4" fill="#ffb54c" />
      <circle cx="54" cy="61" r="2.5" fill="#67c9be" />
      <rect x="83" y="12" width="58" height="58" rx="19" fill={`url(#${id})`} stroke="#3b63e2" strokeWidth="1" />
      <g stroke="#fff" strokeWidth="2.8">
        <path d="M112 30v-6h-6m-10 18h-3m38 0h-3" />
        <rect x="96" y="30" width="32" height="25" rx="7" fill="white" fillOpacity=".12" />
        <path d="M106 40v4m12-4v4" strokeWidth="3.6" />
      </g>
    </svg>
  );
}
