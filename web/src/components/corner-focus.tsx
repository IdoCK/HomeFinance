import { useEffect } from 'react';

// A single overlay also works on native controls that cannot render pseudo-elements.
// Only suppress the browser outline when we can actually paint the replacement.
export function CornerFocus() {
  useEffect(() => {
    if (!window.ResizeObserver || !window.CSS?.supports('mask-image', 'linear-gradient(black,black)')) return;
    const frame = document.createElement('div');
    frame.className = 'corner-focus';
    frame.setAttribute('aria-hidden', 'true');
    let target: HTMLElement | null = null;
    let tick = 0;
    const clear = () => {
      cancelAnimationFrame(tick);
      target?.removeAttribute('data-corner-focus');
      target = null;
      frame.remove();
    };
    function paint() {
      if (!target || !target.isConnected || !target.matches(':focus-visible')) return clear();
      const rect = target.getBoundingClientRect();
      if (!rect.width || !rect.height) return clear();
      const style = getComputedStyle(target);
      const stroke = 3;
      const corners = [style.borderTopLeftRadius, style.borderTopRightRadius,
        style.borderBottomLeftRadius, style.borderBottomRightRadius];
      // Add the stroke to the *used* radii, so the inner edge hugs the control.
      const radii = corners.map(value => {
        const [x,y=x] = value.split(' ');
        const px = (v:string, size:number) => parseFloat(v) * (v.endsWith('%') ? size / 100 : 1);
        return [px(x, rect.width), px(y, rect.height)];
      });
      const [tl,tr,bl,br] = radii;
      const scale = Math.min(1, rect.width / Math.max(tl[0]+tr[0], bl[0]+br[0]),
        rect.height / Math.max(tl[1]+bl[1], tr[1]+br[1]));
      const outer = (axis:number) => [tl,tr,br,bl].map(r => r[axis] * scale + stroke + 'px').join(' ');
      const arm = Math.max(12, Math.max(...radii.flat()) * scale + stroke + 5);
      Object.assign(frame.style, {
        left: rect.left - stroke + 'px', top: rect.top - stroke + 'px',
        width: rect.width + 2 * stroke + 'px', height: rect.height + 2 * stroke + 'px',
        borderRadius: outer(0) + ' / ' + outer(1), borderWidth: stroke + 'px',
      });
      frame.style.setProperty('--arm', arm + 'px');
      if (target.getAnimations().length || target.closest('[data-state="open"]')?.getAnimations().length)
        tick = requestAnimationFrame(paint);
    }
    const schedule = () => {
      cancelAnimationFrame(tick);
      tick = requestAnimationFrame(paint);
    };
    const sync = () => {
      const el = document.activeElement;
      if (el === target) return schedule();
      clear();
      if (!(el instanceof HTMLElement) || el === document.body || el.tagName === 'MAIN' ||
          !el.matches(':focus-visible')) return;
      target = el;
      (el.closest('dialog[open]') ?? document.body).append(frame);
      el.setAttribute('data-corner-focus', '');
      paint();
    };
    const observer = new ResizeObserver(schedule);
    const changes = new MutationObserver(schedule);
    const focus = () => {
      sync();
      if (target) {
        observer.observe(target);
        changes.observe(target, {attributes:true, attributeFilter:["aria-pressed", "class"]});
      }
    };
    const blur = () => { observer.disconnect(); changes.disconnect(); clear(); };
    document.addEventListener('focusin', focus);
    document.addEventListener('focusout', blur);
    document.addEventListener('keydown', focus);
    document.addEventListener('pointerdown', schedule);
    document.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    return () => {
      blur();
      document.removeEventListener('focusin', focus);
      document.removeEventListener('focusout', blur);
      document.removeEventListener('keydown', focus);
      document.removeEventListener('pointerdown', schedule);
      document.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
    };
  }, []);
  return null;
}
