export function composerHeight() {
  return document.getElementById("composer")?.offsetHeight ?? 0;
}

/** Use the same available rectangle for packing the board and framing it. */
export function boardFrame() {
  const phone = window.innerWidth <= 630;
  const left = phone ? 22 : 48;
  const panel = document.querySelector<HTMLElement>(".plan-panel");
  const right = panel && !phone ? panel.offsetWidth + 40 : left;
  const summary = document.querySelector<HTMLElement>(".run-summary");
  const toolbar = document.querySelector<HTMLElement>(".image-tools");
  const map = document.querySelector<HTMLElement>(".react-flow__minimap");
  const top = Math.max(phone ? 128 : 96, summary ? summary.offsetTop + summary.offsetHeight - 20 : 0);
  // A fit can zoom out far enough to dock the selected image's actions.
  const dockHeight = toolbar && (window.innerWidth < 980 || summary) ? toolbar.offsetHeight + 8 : 0;
  const bottom = Math.max(composerHeight() + dockHeight,
    map ? map.offsetHeight + 70 : 0);
  return {
    view: { w: Math.max(1, window.innerWidth - left - right), h: Math.max(1, window.innerHeight - top - bottom) },
    padding: { top: `${top}px`, bottom: `${bottom}px`, left: `${left}px`, right: `${right}px` } as const,
  };
}
