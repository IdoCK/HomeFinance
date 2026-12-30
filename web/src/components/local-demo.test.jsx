import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { test, expect, vi } from 'vitest';

vi.mock('@/lib/persona', () => ({ usePersona: () => ({
  persona: 'you', personId: 1, names: { you: 'Dom', spouse: 'Abby' }, setPersona: vi.fn(),
}) }));
vi.mock('@/lib/currency', () => ({ useCurrency: () => ({currency: 'USD', setCurrency: vi.fn()}) }));
vi.mock('@/lib/theme', () => ({ useTheme: () => ({theme: 'light', toggle: vi.fn()}) }));

test('all working pages are reachable from the full demo', async () => {
  vi.stubEnv('MODE', 'local-demo');
  try {
    const { CalmSidebar } = await import('./calm-sidebar');
    render(<MemoryRouter><CalmSidebar onMobileOpenChange={() => {}} /></MemoryRouter>);
    expect(screen.getByText('Demo')).toBeVisible();
    await userEvent.click(screen.getByRole('button', {name: 'Open navigation'}));
    const enabled = screen.getAllByRole('link').map(el => el.getAttribute('href'));
    expect(enabled).toEqual(expect.arrayContaining([
      '/', '/transactions', '/budgets', '/networth', '/import', '/analysis', '/insights',
      '/plan', '/recurring', '/goals', '/events', '/sources', '/security', '/settings', '/guide', '/studio',
    ]));
    expect(document.querySelector('[role=link][aria-disabled=true]')).toBeNull();
  } finally {
    vi.unstubAllEnvs();
  }
});
