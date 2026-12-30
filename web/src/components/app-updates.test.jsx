import { afterEach, expect, test, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppUpdates } from './app-updates';

afterEach(() => vi.unstubAllGlobals());
const response = data => ({ok: true, json: async () => data});

test('contacts the release service only on request and requires an explicit install', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce(response({release: 11, label: 'Windows build 11'}))
    .mockResolvedValueOnce(response({available: 12}))
    .mockResolvedValueOnce(response({pending: 12}));
  vi.stubGlobal('fetch', request);
  render(<AppUpdates />);
  const check = await screen.findByRole('button', {name: 'Check for updates'});
  expect(request).toHaveBeenCalledTimes(1);
  expect(request.mock.calls[0][0]).toBe('/api/version');
  await userEvent.click(check);
  const install = await screen.findByRole('button', {name: 'Install build 12'});
  expect(request).toHaveBeenCalledTimes(2);
  await userEvent.click(install);
  expect(request).toHaveBeenLastCalledWith('/api/updates/install?release=12',
    {method: 'POST', headers: {'X-HomeFinance-Update': '1'}});
  expect(await screen.findByText(/reopen the same EXE/)).toBeInTheDocument();
});

test('source installs offer the canonical download without replacing any files', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({release: 0, label: 'Source'})));
  render(<AppUpdates />);
  expect(await screen.findByRole('link')).toHaveAttribute('href',
    'https://github.com/IdoCK/HomeFinance/releases/latest/download/HomeFinance.exe');
  expect(screen.queryByRole('button')).toBeNull();
});
