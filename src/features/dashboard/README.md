# Dashboard data flow

- `components/dashboard-client.tsx` owns URL navigation, priority filter controls, preview dialogs, and task actions.
- `hooks/use-dashboard-summary.ts` owns guest summary calculation and account summary loading/refresh.
- `types/dashboard-query.ts` defines query/result types and parameter serialization independently of UI components.
- `repositories/dashboard-repository.ts` reads the summary and active task pages using the shared JSON client.

Account summaries are keyed by account, range, and priority filters. Switching that scope hides the previous result and cancels its request. A delayed action cannot refresh a scope the user has left. Refresh failures retain data for the same scope and expose an error for retry.

Guest summaries derive from the task Store. Priority filters affect the focus list only, matching the account API. Summary metrics describe the selected range. Preview dialogs are scoped to their opening account.

## Task orbit

The orbit shows unfinished tasks across all dates, independent of the summary and its filters. `hooks/use-orbit-page.ts` uses the current workspace's task store when available. A restored web session without a loaded store requests one active page when the orbit approaches the viewport. The request is keyed by account, page and capacity. Only an empty workspace shows illustrative labels.

`utils/orbit-layout.ts` projects all rings and the raised hub from the same perspective. It reserves space for each upright label at its projected size. `utils/orbit-motion.ts` handles release velocity, damped zoom and the shortest return path. `hooks/use-orbit-camera.ts` draws these changes in a single animation frame loop that stops when the view settles. Pausing or requesting reduced motion keeps direct control and skips inertia and easing.

Drag or use the arrow keys to rotate, zoom with the plus and minus keys or Shift + wheel, and press Home to reset. Releasing while stationary stops the turn. Ordinary scrolling and browser pinch zoom stay with the page.

Hovering lifts the card surface while the button stays in place. Clicking a task or pressing Enter turns the selected card to the front along the shortest arc, preserving tilt and zoom. The camera follows the task by ID across layout changes and opens its quick view after the final frame. A new gesture, a different selection, Escape or removal of the task cancels the pending preview. Closing the dialog restores focus to the card without resetting the view. Press Escape again to clear the selection.
