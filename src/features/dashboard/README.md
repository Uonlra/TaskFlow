# Dashboard data flow

- `components/dashboard-client.tsx` owns URL navigation, priority filter controls, preview dialogs, and task actions.
- `hooks/use-dashboard-summary.ts` owns guest summary calculation and account summary loading/refresh.
- `types/dashboard-query.ts` defines query/result types and parameter serialization independently of UI components.
- `repositories/dashboard-repository.ts` reads the summary and active task pages using the shared JSON client.

Account summaries are keyed by account, range, and priority filters. Switching that scope hides the previous result and cancels its request. A delayed action cannot refresh a scope the user has left. Refresh failures retain data for the same scope and expose an error for retry.

Guest summaries derive from the task Store. Priority filters affect the focus list only, matching the account API. Summary metrics describe the selected range. Preview dialogs are scoped to their opening account.

## Task gallery

The gallery covers unfinished tasks across all dates, independently of the summary filters. `hooks/use-orbit-page.ts` uses workspace tasks when available. A restored account session with no loaded task store requests one group as the gallery approaches the viewport. A group holds four, six or eight tasks depending on the container width. Only a new, empty workspace shows labelled examples.

`utils/orbit-layout.ts` places the current task at the front. Its two neighbours face inward and recede in perspective. Longer groups wrap outside the visible area. A pair shares the available space on desktop. On narrow screens, adjacent cards show only their covers. The local day and night illustrations are decorative.

`hooks/use-orbit-camera.ts` applies transforms in a short-lived animation loop. React updates the current task when the closest card changes. `utils/orbit-motion.ts` settles a drag on a card, damps zoom changes and turns toward a selection along the shortest arc. Pausing or requesting reduced motion keeps direct control without inertia or easing.

Drag horizontally, use the left and right arrow keys or the controls below the cards to browse. Adjust tilt by dragging vertically with a mouse or using the up and down keys. Zoom with the plus and minus keys or Shift + wheel. Press Home to reset. Ordinary scrolling and browser pinch zoom stay with the page.

Clicking a task or pressing Enter brings it to the foreground and opens the latest version of that task in the existing quick view. A new gesture, a different selection, Escape or removal of the task cancels the pending preview. Closing the dialog restores focus to the task without resetting the view.
