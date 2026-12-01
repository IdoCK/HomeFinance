import { flushSync } from "react-dom";

let active: ViewTransition | undefined;
export function supportsSectionMotion() {
  return typeof document.startViewTransition === "function" && !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}
export function changeSection(update: () => void) {
  if (!supportsSectionMotion()) {
    update();
    return;
  }
  active?.skipTransition();
  const transition = document.startViewTransition(() => flushSync(update));
  active = transition;
  void transition.finished.then(() => { if (active === transition) active = undefined; });
}
