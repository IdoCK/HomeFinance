import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, test, vi } from 'vitest';
import ImportBatch from './ImportBatch';
const mocks = vi.hoisted(() => ({ parse: vi.fn(), commit: vi.fn(), personId: 1 }));
vi.mock('@/lib/api', () => ({ getCategories: async () => [{ name: 'Groceries' }, { name: 'Transport' }], getOllamaStatus: async () => ({ ok: true, message: 'Local model ready' }) }));
vi.mock('@/lib/persona', () => ({ usePersona: () => ({ personId: mocks.personId, people: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Mara' }] }) }));
vi.mock('@/lib/planning-api', () => ({ parseBatch: mocks.parse, commitBatch: mocks.commit }));
function preview(name, owner, currency) { return { files: [{ preview_id: name, filename: name, source: 'bank', person_id: owner, account_key: 'checking', rows: [{ row_id: 1, date: '2026-11-01', description: 'Groceries', amount: -20, category: 'Food', currency, included: true, state: 'posted', provenance: { row_number: 2 } }], warnings: [] }], warnings: [] }; }
test('combined review preserves per-file owner and currency across persona changes', async () => {
  mocks.parse.mockImplementation(async (files, owner, currency) => preview(files[0].name, owner, currency));
  mocks.commit.mockResolvedValue({ imported: 2, skipped_files: 0 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['home'], { month: '2026-11' });
  const view = () => <QueryClientProvider client={client}><MemoryRouter><ImportBatch /></MemoryRouter></QueryClientProvider>;
  const { rerender } = render(view());
  await userEvent.upload(screen.getByLabelText('Statement files'), [new File(['date,amount'], 'first.csv', { type: 'text/csv' }), new File(['date,amount'], 'second.csv', { type: 'text/csv' })]);
  await userEvent.selectOptions(screen.getByLabelText('Owner for second.csv'), '2');
  await userEvent.selectOptions(screen.getByLabelText('Currency for first.csv'), 'USD');
  await userEvent.selectOptions(screen.getByLabelText('Currency for second.csv'), 'ILS');
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  expect(await screen.findByRole('heading', { name: 'Your combined review' })).toBeInTheDocument();
  mocks.personId = 2;
  rerender(view());
  expect(screen.getByText(/Owner: Ada/)).toBeInTheDocument();
  expect(screen.getByText(/Owner: Mara/)).toBeInTheDocument();
  await userEvent.clear(screen.getByLabelText('Description for first.csv row 1'));
  fireEvent.change(screen.getByLabelText('Description for first.csv row 1'), { target: { value: 'Reviewed groceries' } });
  await userEvent.click(screen.getByRole('button', { name: 'Import 2 reviewed rows' }));
  await waitFor(() => expect(mocks.commit).toHaveBeenCalledWith(expect.arrayContaining([
    expect.objectContaining({ preview_id: 'first.csv', person_id: 1, rows: [expect.objectContaining({ description: 'Reviewed groceries', currency: 'USD' })] }),
    expect.objectContaining({ preview_id: 'second.csv', person_id: 2, rows: [expect.objectContaining({ currency: 'ILS' })] }),
  ])));
  expect(await screen.findByRole('status')).toHaveTextContent('2 transactions imported');
  expect(client.getQueryState(['home']).isInvalidated).toBe(true);
});

test('invalid review values identify their specific field and statement row', async () => {
  mocks.parse.mockImplementation(async () => {
    const value = preview('invalid.csv', 1, '');
    Object.assign(value.files[0].rows[0], { date: '', description: '', amount: '' });
    return value;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><ImportBatch /></MemoryRouter></QueryClientProvider>);
  await userEvent.upload(screen.getByLabelText('Statement files'), new File(['date,amount'], 'invalid.csv', { type: 'text/csv' }));
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  const date = await screen.findByLabelText('Date for invalid.csv row 1');
  for (const field of [date, screen.getByLabelText('Description for invalid.csv row 1'), screen.getByLabelText('Amount for invalid.csv row 1'), screen.getByLabelText('Currency for invalid.csv row 1')]) {
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(document.getElementById(field.getAttribute('aria-describedby'))).toHaveTextContent('invalid.csv row 1');
  }
  await userEvent.selectOptions(screen.getByLabelText('Currency for invalid.csv row 1'), 'USD');
  expect(screen.getByLabelText('Currency for invalid.csv row 1')).not.toHaveAttribute('aria-invalid', 'true');
  expect(screen.getByRole('button', { name: 'Import 1 reviewed row' })).toBeDisabled();
});


test('drop appends files without resetting configured owners and shows local parser readiness', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><ImportBatch /></MemoryRouter></QueryClientProvider>);
  expect(await screen.findByText(/Local parser ready/)).toBeInTheDocument();
  await userEvent.upload(screen.getByLabelText('Statement files'), new File(['date,amount'], 'owned.csv', { type: 'text/csv' }));
  await userEvent.selectOptions(screen.getByLabelText('Owner for owned.csv'), '2');
  fireEvent.drop(screen.getByLabelText('Statement files').closest('label'), { dataTransfer: { files: [new File(['date,amount'], 'dropped.tsv', { type: 'text/tab-separated-values' })] } });
  expect(screen.getByLabelText('Owner for owned.csv')).toHaveValue('2');
  expect(screen.getByLabelText('Owner for dropped.tsv')).toBeInTheDocument();
});

test('bulk review currency changes only selected rows in its explicit file scope and preserves edits', async () => {
  mocks.parse.mockImplementation(async () => {
    const value = preview('first.csv', 1, 'USD');
    value.files[0].rows.push({ ...value.files[0].rows[0], row_id: 2, description: 'Not imported', selected: false });
    value.files.push(preview('second.csv', 2, 'GBP').files[0]);
    return value;
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><MemoryRouter><ImportBatch /></MemoryRouter></QueryClientProvider>);
  await userEvent.upload(screen.getByLabelText('Statement files'), new File(['date,amount'], 'first.csv', { type: 'text/csv' }));
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  const description = await screen.findByLabelText('Description for first.csv row 1');
  fireEvent.change(description, { target: { value: 'Reviewed groceries' } });
  await userEvent.selectOptions(screen.getByLabelText('Choose existing category for first.csv row 1'), 'Transport');
  expect(screen.getByLabelText('Category for first.csv row 1')).toHaveValue('Transport');
  await userEvent.selectOptions(screen.getByLabelText('Currency scope'), 'first.csv');
  await userEvent.selectOptions(screen.getByLabelText('Review currency'), 'ILS');
  await userEvent.click(screen.getByRole('button', { name: /Apply currency to 1 selected row/ }));
  expect(screen.getByLabelText('Currency for first.csv row 1')).toHaveValue('ILS');
  expect(screen.getByLabelText('Currency for first.csv row 2')).toHaveValue('USD');
  expect(screen.getByLabelText('Currency for second.csv row 1')).toHaveValue('GBP');
  expect(description).toHaveValue('Reviewed groceries');
  expect(screen.getByText(/Owner: Mara/)).toBeInTheDocument();
});

async function reviewTwoFiles(second) {
  const batch = preview('first.csv', 1, 'USD');
  batch.files.push(second);
  mocks.parse.mockResolvedValueOnce(batch);
  mocks.commit.mockClear().mockResolvedValue({ imported: 1, skipped_files: 0 });
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><ImportBatch /></MemoryRouter></QueryClientProvider>);
  await userEvent.upload(screen.getByLabelText('Statement files'), ['first.csv', 'second.csv'].map(name => new File(['date,amount'], name, { type: 'text/csv' })));
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  return screen.findByLabelText('Import second.csv row 1');
}

test('deselecting a whole file omits it from the commit and leaves spending exclusions intact', async () => {
  const skip = await reviewTwoFiles(preview('second.csv', 2, 'USD').files[0]);
  await userEvent.click(skip);
  await userEvent.click(screen.getByLabelText('Include first.csv row 1 in spending'));
  await userEvent.click(screen.getByLabelText('Import first.csv row 1'));
  expect(screen.getByRole('button', { name: /Import 0 reviewed/ })).toBeDisabled();
  await userEvent.click(screen.getByLabelText('Import first.csv row 1'));
  await userEvent.click(screen.getByRole('button', { name: /Import 1 reviewed/ }));
  await waitFor(() => expect(mocks.commit).toHaveBeenCalledWith([
    expect.objectContaining({ preview_id: 'first.csv', rows: [expect.objectContaining({ included: false })] }),
  ]));
});

test.each(['unknown', 'bank'])('skipped files with %s source and unresolved warnings do not block valid rows', async (source) => {
  const second = preview('second.csv', 2, '').files[0];
  const skip = await reviewTwoFiles({ ...second, source, warnings: ['Check statement type'] });
  expect(screen.getByRole('button', { name: /Import 2 reviewed/ })).toBeDisabled();
  await userEvent.click(skip);
  expect(screen.getByRole('button', { name: /Import 1 reviewed/ })).toBeEnabled();
  await userEvent.click(skip);
  expect(screen.getByRole('button', { name: /Import 2 reviewed/ })).toBeDisabled();
});

test('long categories stay in a wrapping editor and save as a single category', async () => {
  await reviewTwoFiles(preview('second.csv', 2, 'USD').files[0]);
  const editor = screen.getByLabelText('Category for first.csv row 1');
  const long = 'Household repairs and maintenance ' + 'x'.repeat(65);
  await userEvent.click(editor);
  expect(editor.tagName).toBe('TEXTAREA');
  fireEvent.change(editor, { target: { value: long } });
  expect(editor).toHaveFocus();
  expect(editor).toHaveValue(long);
  await userEvent.click(screen.getByRole('button', { name: /Import 2 reviewed/ }));
  await waitFor(() => expect(mocks.commit.mock.calls[0][0][0].rows[0].category).toBe(long));
});

test('link a shared balance account without replacing the import key', async () => {
  const batch = preview('bank.csv', 1, 'USD');
  batch.files[0].balance_accounts = [{ id: 9, name: 'Joint', currency: 'USD', person_id: null }];
  mocks.parse.mockResolvedValueOnce(batch);
  mocks.commit.mockClear().mockResolvedValueOnce({ imported: 1, balances_recorded: 1 });
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><ImportBatch /></MemoryRouter></QueryClientProvider>);
  await userEvent.upload(screen.getByLabelText('Statement files'), new File(['date,amount'], 'bank.csv', { type: 'text/csv' }));
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  await userEvent.selectOptions(await screen.findByLabelText('Balance account for bank.csv'), '9');
  await userEvent.click(screen.getByRole('button', { name: /Import 1 reviewed/ }));
  expect(await screen.findByRole('status')).toHaveTextContent('1 dated balance recorded');
  expect(mocks.commit).toHaveBeenCalledWith([expect.objectContaining({ account_id: 9, account_key: 'checking' })]);
});
