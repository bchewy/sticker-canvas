let movingUntil = 0;

/**
 * Duration for a camera move that is about to start: instant when the system
 * asks for reduced motion. Every eased camera move takes its duration from
 * here, which is how `cameraMoving` knows one is still in flight.
 */
export function cameraMs(ms: number) {
  const duration = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms;
  if (duration) movingUntil = performance.now() + duration;
  return duration;
}

/** True while an eased camera move may still be running. */
export function cameraMoving() {
  return performance.now() < movingUntil;
}
