"use client";

import { useEffect, useEffectEvent, useRef } from "react";

// Each tab rechecks its own authenticated status. No Key or configuration is sent.
// A channel never receives its own messages, so a save keeps its local confirmation.
export function useKeyStatusChannel(accountId: string, refresh: () => void) {
  const active = useRef<BroadcastChannel | null>(null);
  const onChange = useEffectEvent(refresh);
  useEffect(() => {
    let channel: BroadcastChannel;
    try {
      channel = new BroadcastChannel(`taskflow.assistant-key.${encodeURIComponent(accountId)}`);
    } catch {
      // Embedded browsers may restrict cross-tab messaging.
      return;
    }
    active.current = channel;
    channel.onmessage = (event) => {
      if (event.data === "changed") onChange();
    };
    return () => {
      active.current = null;
      channel.close();
    };
  }, [accountId]);

  return function notifyKeyStatusChanged() {
    try {
      active.current?.postMessage("changed");
    } catch {
      // Closing a tab must not turn a successful save into an error.
    }
  };
}
