import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, test } from 'vitest';
import { Pill } from './pill';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './tabs';

test('filter pills expose selection while ordinary actions stay ordinary buttons', async () => {
  function Filters() {
    const [selected, setSelected] = useState(false);
    return <><Pill active={selected} onClick={() => setSelected(!selected)}>Weekends</Pill><Pill onClick={() => setSelected(false)}>Clear</Pill></>;
  }
  render(<Filters />);
  const weekends = screen.getByRole('button', { name: 'Weekends' });
  expect(weekends).toHaveAttribute('aria-pressed', 'false');
  expect(screen.getByRole('button', { name: 'Clear' })).not.toHaveAttribute('aria-pressed');
  await userEvent.click(weekends);
  expect(weekends).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
  expect(weekends).toHaveAttribute('aria-pressed', 'false');
});

test('tab selection follows keyboard changes immediately and preserves the final rapid selection', async () => {
  render(<Tabs defaultValue="explore"><TabsList aria-label="Analysis views"><TabsTrigger value="explore">Explore</TabsTrigger><TabsTrigger value="compare">Compare</TabsTrigger><TabsTrigger value="people" disabled>People</TabsTrigger></TabsList><TabsContent value="explore">Explore values</TabsContent><TabsContent value="compare">Comparison values</TabsContent></Tabs>);
  screen.getByRole('tab', { name: 'Explore' }).focus();
  await userEvent.keyboard('{ArrowRight}');
  expect(screen.getByRole('tab', { name: 'Compare' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tabpanel')).toHaveTextContent('Comparison values');
  await userEvent.keyboard('{Home}{End}{Home}');
  expect(screen.getByRole('tab', { name: 'Explore' })).toHaveFocus();
  expect(screen.getByRole('tab', { name: 'Explore' })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('tabpanel')).toHaveTextContent('Explore values');
});
