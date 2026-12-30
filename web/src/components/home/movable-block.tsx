import { useEffect, useRef, type ReactNode, type PointerEvent } from 'react';
import { GripVertical } from 'lucide-react';

type Props = {
  children: ReactNode;
  preview?: ReactNode;
  id: number;
  label: string;
  disabled: boolean;
  review: boolean;
  move: (from: number, to: number) => void;
};

// Capture on a dedicated handle so chart scrubbing and normal page scrolling stay independent.
export function MovableBlock({children, id, label, disabled, review, move, preview}: Props) {
  const cleanup = useRef<(() => void) | null>(null);
  useEffect(()=>()=>cleanup.current?.(),[]);
  const start = (event: PointerEvent<HTMLButtonElement>) => {
    if (disabled || !event.isPrimary || event.button !== 0 || cleanup.current) return;
    const handle=event.currentTarget;
    const source=handle.parentElement!;
    const grid=source.parentElement!;
    const origin=source.getBoundingClientRect();
    const pointer=event.pointerId;
    const dx=event.clientX-origin.left, dy=event.clientY-origin.top;
    const tiles = Array.from(grid.querySelectorAll<HTMLElement>(':scope > [data-block]'));
    const from = tiles.indexOf(source);
    // Hit-test fixed slots, never moving cards. This avoids toggling back and
    // forth when the two rows have different heights or a full-width review.
    const slots = tiles.map(tile => tile.getBoundingClientRect());
    const panel = grid.closest<HTMLElement>('.dash-body, .calm-main');
    const scrollY = () => panel ? panel.scrollTop : window.scrollY;
    const scrollStart = scrollY();
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const shifts = new Map<HTMLElement, Animation>();
    let slot = from;
    let committed = false;
    let anchor = origin;
    let x=event.clientX, y=event.clientY, frame=0;
    const showOrder = (next: number) => {
      if (next === slot) return;
      slot = next;
      // CSS order preserves pointer capture, chart state and focus until drop.
      const order = tiles.slice();
      order.splice(slot, 0, ...order.splice(from, 1));
      const before = tiles.map(tile => tile.getBoundingClientRect());
      shifts.forEach(animation => animation.cancel());
      shifts.clear();
      source.style.removeProperty('transform');
      order.forEach((tile, index) => { tile.style.order = String(index); });
      const after = tiles.map(tile => tile.getBoundingClientRect());
      anchor = after[from];
      if (reduceMotion) return;
      tiles.forEach((tile, index) => {
        if (tile === source) return;
        const left = before[index].left - after[index].left;
        const top = before[index].top - after[index].top;
        if (left || top) shifts.set(tile, tile.animate([
          {transform: 'translate('+left+'px,'+top+'px)'}, {transform: 'translate(0,0)'}
        ], {duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)'}));
      });
    };
    const clear = () => {
      if (!cleanup.current) return;
      cleanup.current=null;
      cancelAnimationFrame(frame);
      handle.removeEventListener('pointermove',track);
      handle.removeEventListener('pointerup',drop);
      handle.removeEventListener('lostpointercapture',clear);
      handle.removeEventListener('pointercancel',clear);
      window.removeEventListener('keydown',escape);
      window.removeEventListener('blur',clear);
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
      source.style.removeProperty('transform');
      source.removeAttribute('data-lifted');
      grid.removeAttribute('data-dragging');
      if (!committed) {
        shifts.forEach(animation => animation.cancel());
        tiles.forEach(tile => tile.style.removeProperty('order'));
      }
    };
    const escape = (e: KeyboardEvent) => {
      if(e.key==='Escape') { e.preventDefault(); clear(); }
    };
    let anchorScroll = scrollStart;
    const paint = () => {
      const pageY = y + scrollY() - scrollStart;
      const next = slots.findIndex(rect => x >= rect.left && x <= rect.right &&
        pageY >= rect.top && pageY <= rect.bottom);
      if (next >= 0 && slot !== next) {
        showOrder(next);
        anchorScroll = scrollY();
      }
      const left = x - dx - anchor.left;
      const top = y - dy - anchor.top + scrollY() - anchorScroll;
      source.style.transform='translate3d('+left+'px,'+top+'px,0)';
    };
    const scroll = () => {
      const viewport = panel?.getBoundingClientRect();
      const speed = y < (viewport?.top ?? 0) + 42 ? -10 : y > (viewport?.bottom ?? innerHeight) - 42 ? 10 : 0;
      if(speed) { (panel ?? window).scrollBy(0,speed); paint(); }
      frame=requestAnimationFrame(scroll);
    };
    function track(e:globalThis.PointerEvent) {
      if(e.pointerId!==pointer) return;
      x=e.clientX; y=e.clientY;
      if (!frame) {
        if(Math.hypot(x-event.clientX,y-event.clientY)<5) return;
        source.setAttribute('data-lifted','');
        grid.setAttribute('data-dragging','');
        frame=requestAnimationFrame(scroll);
      }
      paint();
    }
    function drop(e:globalThis.PointerEvent) {
      if(e.pointerId!==pointer) return;
      if(frame) {x=e.clientX; y=e.clientY; paint();}
      const to = tiles[slot].dataset.block;
      const bounds = grid.getBoundingClientRect();
      const inside = x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom;
      committed = inside && slot !== from && to != null;
      const last = source.getBoundingClientRect();
      clear();
      if (committed) move(id, Number(to));
      if (frame && !reduceMotion) {
        const dest = source.getBoundingClientRect();
        const top = last.top - dest.top;
        source.animate([
          {transform:'translate('+(last.left-dest.left)+'px,'+top+'px)', zIndex:10, opacity:.8},
          {transform:'none', zIndex:10, opacity:1},
        ], {duration:180, easing:'cubic-bezier(.2,.8,.2,1)'});
      }
    }
    handle.setPointerCapture(pointer);
    cleanup.current=clear;
    handle.addEventListener('pointermove',track);
    handle.addEventListener('pointerup',drop);
    handle.addEventListener('pointercancel',clear);
    handle.addEventListener('lostpointercapture',clear);
    window.addEventListener('keydown',escape);
    window.addEventListener('blur',clear);
  };
  return <div className="db-block" data-block={id} data-review={review}>
    <button type="button" className="db-grip" aria-label={'Reorder '+label} aria-disabled={disabled}
      title="Drag to reorder or use the arrow keys" onPointerDown={start}
      onKeyDown={event=>{
        if(disabled) return;
        const step = ['ArrowLeft','ArrowUp'].includes(event.key) ? -1 :
          ['ArrowRight','ArrowDown'].includes(event.key) ? 1 : 0;
        if (!step) return;
        event.preventDefault();
        const tile=event.currentTarget.parentElement!;
        const next=step<0?tile.previousElementSibling:tile.nextElementSibling;
        if(next instanceof HTMLElement && next.dataset.block!=null) move(id,Number(next.dataset.block));
      }}><GripVertical size={16} aria-hidden/>{preview}</button>
    {children}
  </div>;
}
