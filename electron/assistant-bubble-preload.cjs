const { ipcRenderer } = require("electron");

const CHANNEL = "taskflow:assistant:bubble";

window.addEventListener("DOMContentLoaded", () => {
  const button = document.querySelector("button");
  let gesture;

  button.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0 || gesture) return;
    gesture = {
      id: event.pointerId,
      startX: event.screenX,
      startY: event.screenY,
      offsetX: event.clientX,
      offsetY: event.clientY,
      dragging: false,
    };
    button.setPointerCapture(event.pointerId);
  });

  function move(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    if (!gesture.dragging && Math.hypot(event.screenX - gesture.startX, event.screenY - gesture.startY) < 6) return;
    gesture.dragging = true;
    ipcRenderer.send(CHANNEL, "move", {
      x: event.screenX,
      y: event.screenY,
      offsetX: gesture.offsetX,
      offsetY: gesture.offsetY,
    });
  }
  button.addEventListener("pointermove", move);

  function finish(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    if (event.type === "pointerup") move(event);
    if (gesture.dragging) ipcRenderer.send(CHANNEL, "end");
    else if (event.type === "pointerup") ipcRenderer.send(CHANNEL, "open");
    gesture = undefined;
  }
  button.addEventListener("pointerup", finish);
  button.addEventListener("pointercancel", finish);
  button.addEventListener("lostpointercapture", finish);
  button.addEventListener("click", (event) => {
    // Native keyboard and accessibility activation have no preceding pointer gesture.
    if (event.detail === 0) ipcRenderer.send(CHANNEL, "open");
  });
});
