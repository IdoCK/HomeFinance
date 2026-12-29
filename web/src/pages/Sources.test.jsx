import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import Sources from './Sources';
const mocks = vi.hoisted(() => ({ personId: 1, get: vi.fn(), add: vi.fn(), edit: vi.fn(), pull: vi.fn(), api: vi.fn() }));
vi.mock('@/lib/planning-api', () => ({ getSources: mocks.get, addSource: mocks.add, editSource: mocks.edit, pullSources: mocks.pull }));
vi.mock('@/lib/api', () => ({ apiGet: mocks.api, getNetWorth: () => Promise.resolve({ accounts: [{ id: 5, name: 'Checking', currency: 'USD' }] }), apiSend: vi.fn() }));
vi.mock('@/lib/persona', () => ({ usePersona: () => ({ personId: mocks.personId, people: [{ id: 1, name: 'Ada' }] }) }));
const data = { sources: [{ id: 1, name: 'Statements', provider: 'folder', enabled: true, status: 'setup_needed', config: { folder: 'C:\\Statements' }, last_attempt: null, last_success: null, data_as_of: null, message: 'Choose a folder' }], providers: [{ id: 'folder', name: 'Statement folder', configured: true, description: 'Read local statements.', fields: ['folder', 'person_id', 'currency'] }, { id: 'ibkr', name: 'Interactive Brokers', configured: false, description: 'Flex connection', fields: ['token'] }] };
function show() { return render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><MemoryRouter><Sources /></MemoryRouter></QueryClientProvider>); }
beforeEach(() => { mocks.personId = 1; vi.clearAllMocks(); mocks.get.mockResolvedValue(data); mocks.edit.mockResolvedValue({}); mocks.add.mockResolvedValue({}); mocks.pull.mockResolvedValue({ results: [{ source_id: 1, name: 'Statements', status: 'setup_needed', message: 'Folder not found', new_files: 0 }] }); vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ files: [{ source_id: 1, path: 'C:\\Statements\\bank.csv', filename: 'bank.csv' }] }) })); });
afterEach(() => vi.unstubAllGlobals());
test('source failures preserve honest dates and staged review is directly accessible', async () => {
  show();
  expect(await screen.findByText('Not connected yet')).toBeInTheDocument();
  expect(screen.getByText('Not attempted')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open statement review' })).toHaveAttribute('href', '/import?staged=1');
  expect(screen.getByText('Setup needed')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Pull latest' }));
  expect(await screen.findByText(/Folder not found/)).toBeInTheDocument();
  expect(screen.getByText('Not connected yet')).toBeInTheDocument();
});
test('an existing source can change configuration and disable without losing history', async () => {
  show();
  await userEvent.click(await screen.findByRole('button', { name: 'Edit source settings' }));
  await userEvent.clear(screen.getByLabelText('Folder path on this computer'));
  await userEvent.type(screen.getByLabelText('Folder path on this computer'), 'C:\\NewStatements');
  await userEvent.click(screen.getByRole('button', { name: 'Save source settings' }));
  await waitFor(() => expect(mocks.edit).toHaveBeenCalledWith(1, expect.objectContaining({ config: expect.objectContaining({ folder: 'C:\\NewStatements' }) })));
  await userEvent.click(screen.getByRole('button', { name: 'Disable source' }));
  await waitFor(() => expect(mocks.edit).toHaveBeenCalledWith(1, { enabled: false }));
});

test('failed source list refresh retains the last known source and financial dates', async () => {
  mocks.get.mockResolvedValueOnce({ ...data, sources: [{ ...data.sources[0], last_success: '2026-11-01T10:00:00', data_as_of: '2026-10-31' }] }).mockRejectedValue(new Error('Offline'));
  show();
  expect(await screen.findByText('2026-10-31')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Pull latest' }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/last known source information/i);
  expect(screen.getByText('2026-10-31')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /Manual balances.*Update balances/ })).toHaveAttribute('href', '/networth');
  expect(screen.getByRole('link', { name: /Import statements.*Choose files/ })).toHaveAttribute('href', '/import');
});

test('two connected balances cannot overwrite one local account', async () => {
  mocks.get.mockResolvedValue({ ...data, sources: [{ ...data.sources[0], provider: 'plaid', config: {} }] });
  mocks.api.mockResolvedValue({ accounts: [{ external_id: 'a', name: 'First' }, { external_id: 'b', name: 'Second' }] });
  show();
  await userEvent.click(await screen.findByRole('button', { name: /map connected account balances/i }));
  await userEvent.selectOptions(await screen.findByLabelText(/First/), '5');
  await userEvent.selectOptions(screen.getByLabelText(/Second/), '5');
  await userEvent.click(screen.getByRole('button', { name: /save balance mapping/i }));
  expect(await screen.findByRole('alert')).toHaveTextContent(/different local account/);
  expect(mocks.edit).not.toHaveBeenCalled();
  await userEvent.selectOptions(screen.getByLabelText(/Second/), '');
  await userEvent.click(screen.getByRole('button', { name: /save balance mapping/i }));
  await waitFor(() => expect(mocks.edit).toHaveBeenCalledWith(1, { config: { account_map: { a: 5 } } }));
});

test('household has no statement import shortcuts', async () => {
  mocks.personId = undefined;
  show();
  await screen.findByRole('link', { name: /Manual balances/i });
  expect(screen.queryByRole('link', { name: /Import statements|Open statement review/ })).toBeNull();
});
