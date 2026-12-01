import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { Appearance } from './appearance';

const toggle = vi.hoisted(() => vi.fn());
vi.mock('@/lib/theme', () => ({ useTheme: () => ({ theme: 'light', toggle }) }));

test('appearance contains language context and a working theme choice', async () => {
  render(<Appearance />);
  const appearance = screen.getByRole('region', { name: 'Appearance' });
  expect(within(appearance).getByText('Language')).toBeInTheDocument();
  expect(within(appearance).getByText('English')).toBeInTheDocument();
  expect(within(appearance).getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
  await userEvent.click(within(appearance).getByRole('button', { name: 'Dark' }));
  expect(toggle).toHaveBeenCalledOnce();
  expect(within(appearance).queryByRole('option', { name: 'Hebrew' })).not.toBeInTheDocument();
});
