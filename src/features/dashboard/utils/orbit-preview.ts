// React attaches the portal before the dialog takes focus. Only an orbit
// opener needs the preview aligned with the task in the foreground.
export function positionOrbitPreview(overlay: HTMLDivElement | null) {
  const opener = document.activeElement;
  if (!overlay || !(opener instanceof HTMLElement) || !opener.hasAttribute("data-orbit-index")) return;
  const orbit = opener.closest<HTMLElement>(".dashboard-empty-orbit");
  if (!orbit) return;
  overlay.dataset.orbitPreview = orbit.dataset.paused === "true" ? "static" : "animated";

  const measure = () => {
    const { left, width } = orbit.getBoundingClientRect();
    overlay.style.setProperty("--orbit-preview-x", `${left + width / 2}px`);
    if (opener.isConnected) overlay.style.setProperty("--orbit-preview-top", `${opener.getBoundingClientRect().top}px`);
  };
  measure();
  const resize = typeof ResizeObserver !== "undefined" ? new ResizeObserver(measure) : null;
  resize?.observe(orbit);
  window.addEventListener("resize", measure);
  window.addEventListener("scroll", measure, { passive: true });
  return () => {
    resize?.disconnect();
    window.removeEventListener("resize", measure);
    window.removeEventListener("scroll", measure);
  };
}
