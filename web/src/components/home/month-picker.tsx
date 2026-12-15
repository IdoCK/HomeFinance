import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Popover } from 'radix-ui';
import { isBrowserDemo } from '@/lib/browser-demo';
import { monthName } from './home-months';

type Props = {
  month?: string;
  months: string[];
  choose: (month: string) => void;
  slide?: { from: string; to: string };
  onFinish: () => void;
};

export function MonthPicker({ month, months, choose, slide, onFinish }: Props) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(new Date().getFullYear());
  const available = months.map(value => Number(value.slice(0, 4)));
  const first = isBrowserDemo ? Math.min(...available) : Math.max(1000, Math.min(year - 10, ...available));
  const last = isBrowserDemo ? Math.max(...available) : Math.min(9999, Math.max(year + 5, ...available));
  const moving = slide && slide.to === month;
  return <h1 className="mh-month-title" aria-live="polite">
    {month ? <Popover.Root open={open} onOpenChange={next => {
      if (next) setYear(Number(month.slice(0, 4)));
      setOpen(next);
    }}>
      <Popover.Trigger asChild>
        <button className="mh-pick" type="button" aria-label={monthName(month)} title="Choose month and year">
          <span key={month} className="mh-slide" data-previous={moving ? monthName(slide.from) : undefined}
            data-direction={moving ? (month > slide.from ? 'right' : 'left') : undefined}
            onAnimationEnd={event => { if (event.animationName === 'mh-arrive') onFinish(); }}>
            <span>{monthName(month)}</span>
          </span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="mh-popover" aria-label="Choose month and year" sideOffset={8} collisionPadding={12}>
          <div className="mh-year">
            <button type="button" aria-label="Previous year" disabled={year <= first} onClick={() => setYear(year - 1)}><ChevronLeft size={18} /></button>
            <select aria-label="Year" value={year} onChange={event => setYear(Number(event.target.value))}>
              {Array.from({ length: last - first + 1 }, (_, i) => <option key={first + i}>{first + i}</option>)}
            </select>
            <button type="button" aria-label="Next year" disabled={year >= last} onClick={() => setYear(year + 1)}><ChevronRight size={18} /></button>
          </div>
          <div className="mh-months">
            {Array.from({ length: 12 }, (_, i) => {
              const value = year + '-' + String(i + 1).padStart(2, '0');
              return <button type="button" key={value} aria-label={monthName(value)}
                disabled={isBrowserDemo && !months.includes(value)} aria-pressed={month === value}
                onClick={() => { choose(value); setOpen(false); }}>{monthName(value).slice(0, 3)}</button>;
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root> : 'Monthly check-in'}
  </h1>;
}
