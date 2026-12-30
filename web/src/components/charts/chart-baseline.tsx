import { useLayoutEffect, useRef } from 'react';
import { useYAxisScale } from 'recharts';

// The zero line can fall anywhere inside a signed plot. Share its actual SVG
// coordinate with all marks, including dots, without moving labels or axes.
export function ChartBaseline() {
  const scale = useYAxisScale();
  const zero = scale?.(0);
  const marker = useRef<SVGGElement>(null);
  useLayoutEffect(() => {
    const svg = marker.current?.ownerSVGElement;
    if (!svg || zero == null || !Number.isFinite(zero)) return;
    svg.style.setProperty('--plot-zero', zero + 'px');
    return () => { svg.style.removeProperty('--plot-zero'); };
  }, [zero]);
  return <g ref={marker} aria-hidden="true" />;
}
