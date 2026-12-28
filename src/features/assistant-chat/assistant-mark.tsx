import { Bot } from "lucide-react";

import styles from "./assistant-start.module.css";

export function AssistantMark({ size }: { size: number }) {
  return <Bot aria-hidden="true" className={styles.mark} size={size} strokeWidth={1.8} />;
}
