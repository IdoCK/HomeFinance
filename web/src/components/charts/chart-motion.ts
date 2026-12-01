import { usePeriodChartActive } from "../period-motion";
import { matchByDataKey } from 'recharts';

// Recharts' auto mode follows the live OS reduced-motion preference.
const chartMotion = {
  isAnimationActive: 'auto',
  animationBegin: 0,
  animationDuration: 280,
  animationEasing: 'ease-out',
} as const;

// The period clock owns the reveal after a selection. Avoid a second,
// independent Recharts interpolation underneath it.
export function useChartMotion() {
  return usePeriodChartActive() ? chartMotion : { ...chartMotion, isAnimationActive: false as const };
}

export const matchMonth = matchByDataKey('month');
export const matchCategory = matchByDataKey('name');
