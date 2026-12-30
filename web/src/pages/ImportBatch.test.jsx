import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, test, vi } from 'vitest';
import { toast } from 'sonner';
import ImportBatch from './ImportBatch';
const mocks = vi.hoisted(() => ({ parse: vi.fn(), commit: vi.fn(), staged: vi.fn(), personId: 1 }));
vi.mock('@/lib/api', () => ({ getCategories: async () => [{ name: 'Groceries' }, { name: 'Transport' }], getOllamaStatus: async () => ({ ok: true, message: 'Local model ready' }) }));
vi.mock('@/lib/persona', () => ({ usePersona: () => ({ personId: mocks.personId, people: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Mara' }] }) }));
vi.mock('@/lib/planning-api', () => ({ parseBatch: mocks.parse, commitBatch: mocks.commit, parseStaged: mocks.staged }));
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), warning: vi.fn(), error: vi.fn() }),
}));
beforeEach(() => {
  mocks.personId = 1;
  vi.clearAllMocks();
});
function preview(name, owner, currency) { return { files: [{ preview_id: name, filename: name, source: 'bank', person_id: owner, account_key: 'checking', rows: [{ row_id: 1, date: '2026-11-01', description: 'Groceries', amount: -20, category: 'Food', currency, included: true, state: 'posted', provenance: { row_number: 2 } }], warnings: [] }], warnings: [] }; }
test('combined review preserves per-file owner and currency across persona changes', async () => {
  mocks.parse.mockImplementation(async (files, owner, currency) => preview(files[0].name, owner, currency));
  mocks.commit.mockResolvedValue({ imported: 2, skipped_files: 0 });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(['home'], { month: '2026-11' });
  const view = () => <QueryClientProvider client={client}><MemoryRouter><ImportBatch /></MemoryRouter></QueryClientProvider>;
  const { rerender } = render(view());
  await userEvent.upload(screen.getByLabelText('Statement files'), [new File(['date,amount'], 'first.csv', { type: 'text/csv' }), new File(['date,amount'], 'second.csv', { type: 'text/csv' })]);
  await userEvent.click(screen.getByLabelText('Settings for first.csv'));
  await userEvent.click(screen.getByLabelText('Settings for second.csv'));
  await userEvent.selectOptions(screen.getByLabelText('Owner for second.csv'), '2');
  await userEvent.selectOptions(screen.getByLabelText('Currency for first.csv'), 'USD');
  await userEvent.selectOptions(screen.getByLabelText('Currency for second.csv'), 'ILS');
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  expect(await screen.findByRole('table', { name: 'Statement rows' })).toBeInTheDocument();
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
  await userEvent.click(screen.getByLabelText('Settings for owned.csv'));
  await userEvent.selectOptions(screen.getByLabelText('Owner for owned.csv'), '2');
  fireEvent.drop(screen.getByLabelText('Statement files').closest('label'), { dataTransfer: { files: [new File(['date,amount'], 'dropped.tsv', { type: 'text/tab-separated-values' })] } });
  expect(screen.getByLabelText('Owner for owned.csv')).toHaveValue('2');
  expect(screen.getByLabelText('Settings for dropped.tsv')).toHaveAttribute('aria-expanded', 'false');
});

test('review preserves every transaction currency, including excluded rows on later pages', async () => {
  const batch = preview('mixed.csv', 1, 'USD');
  const file = batch.files[0];
  file.rows = Array.from({ length: 51 }, (_, i) => ({ ...file.rows[0], row_id: i + 1,
    currency: i === 50 ? 'ILS' : 'USD', currency_source: 'column' }));
  mocks.parse.mockResolvedValueOnce(batch);
  mocks.commit.mockResolvedValueOnce({ imported: 51 });
  renderImport();
  await userEvent.upload(screen.getByLabelText('Statement files'), new File(['fake'], 'mixed.csv'));
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  const table = await screen.findByRole('table', { name: 'Statement rows' });
  expect(table.compareDocumentPosition(screen.getByText('Statements')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText(/Apply currency|Your combined review|Uncheck Import/)).toBeNull();
  expect(screen.queryByRole('columnheader', { name: 'Import' })).toBeNull();
  const scroll = vi.fn();
  table.parentElement.scrollIntoView = scroll;
  expect(screen.getByLabelText('Previous rows')).toBeDisabled();
  await userEvent.click(screen.getByLabelText('Next rows'));
  expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' }));
  expect(screen.getByLabelText('Next rows')).toBeDisabled();
  expect(screen.getByText('ILS')).toBeVisible();
  await userEvent.click(screen.getByLabelText('Include mixed.csv row 51 in totals'));
  await userEvent.click(screen.getByLabelText('Previous rows'));
  await userEvent.click(screen.getByText('Import 51 reviewed rows'));
  await waitFor(() => expect(mocks.commit).toHaveBeenCalled());
  const saved = mocks.commit.mock.calls[0][0][0].rows;
  expect(saved).toHaveLength(51);
  expect(saved[0].currency).toBe('USD');
  expect(saved[50]).toMatchObject({ currency: 'ILS', currency_source: 'column', included: false });
}, 15000);

async function reviewTwoFiles(second) {
  const batch = preview('first.csv', 1, 'USD');
  batch.files.push(second);
  mocks.parse.mockResolvedValueOnce(batch);
  mocks.commit.mockClear().mockResolvedValue({ imported: 1, skipped_files: 0 });
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><ImportBatch /></MemoryRouter></QueryClientProvider>);
  await userEvent.upload(screen.getByLabelText('Statement files'), ['first.csv', 'second.csv'].map(name => new File(['date,amount'], name, { type: 'text/csv' })));
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  return screen.findByLabelText('Include second.csv row 1 in totals');
}

test('typing preselects the top match, Tab accepts it and excluded files are saved', async () => {
  const totals = await reviewTwoFiles(preview('second.csv', 2, 'USD').files[0]);
  await userEvent.click(totals);
  const editor = screen.getByLabelText('Category for first.csv row 1');
  await userEvent.clear(editor);
  await userEvent.type(editor, 'gro');
  expect(screen.getByRole('option', { name: 'Groceries' })).toHaveAttribute('aria-selected', 'true');
  await userEvent.tab();
  expect(editor).toHaveValue('Groceries');
  await userEvent.click(screen.getByText('Import 2 reviewed rows'));
  await waitFor(() => expect(mocks.commit).toHaveBeenCalledWith([
    expect.objectContaining({ rows: [expect.objectContaining({ category: 'Groceries' })] }),
    expect.objectContaining({ rows: [expect.objectContaining({ included: false })] }),
  ]));
});

test.each(['unknown', 'bank'])('unresolved warnings on %s files still block import even when excluded from totals', async source => {
  const second = preview('second.csv', 2, '').files[0];
  const totals = await reviewTwoFiles({ ...second, source, warnings: ['Check statement type'] });
  await userEvent.click(totals);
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

function renderImport(path = '/import') {
  render(<QueryClientProvider client={new QueryClient()}>
    <MemoryRouter initialEntries={[path]}>
      <ImportBatch />
    </MemoryRouter>
  </QueryClientProvider>);
}

test('drop queues supported files, shows one toast per operation and uses defaults without setup', async () => {
  mocks.parse.mockResolvedValueOnce(preview('card.csv', 1, 'USD'));
  renderImport();
  const drop = screen.getByLabelText('Statement files').closest('label');
  const file = new File(['fake'], 'card.csv');
  fireEvent.dragOver(drop);
  expect(drop).toHaveAttribute('data-active', 'true');
  fireEvent.drop(drop, { dataTransfer: { files: [file, new File([], 'no.pdf'), new File([], 'extra.xls')] } });
  expect(drop).toHaveAttribute('data-active', 'false');
  expect(screen.getByRole('alert')).toHaveTextContent('Other file types were not added');
  expect(screen.queryByText('no.pdf')).not.toBeInTheDocument();
  const zone = drop.closest('.import-drop');
  expect(zone.firstElementChild).toBe(drop);
  expect(zone.querySelectorAll('.import-file')).toHaveLength(2);
  expect(zone).toContainElement(screen.getByLabelText('Settings for card.csv'));
  expect(zone).toContainElement(screen.getByLabelText('Settings for extra.xls'));
  expect(toast.success).toHaveBeenCalledExactlyOnceWith('2 files added');
  expect(toast.warning).toHaveBeenCalledWith('Unsupported files skipped');
  await userEvent.click(screen.getByLabelText('Remove extra.xls'));
  expect(toast).toHaveBeenCalledWith('File removed');
  expect(screen.queryByLabelText('Owner for card.csv')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Statements ready for review'));
  expect(mocks.parse).toHaveBeenCalledWith([file], 1, 'auto', '', 'auto');
  expect(mocks.commit).not.toHaveBeenCalled();
});

test('unrecognized type can be corrected in file settings and parsed again without re-uploading', async () => {
  const batch = preview('a.csv', 1, 'USD');
  batch.files[0].source = 'unknown';
  mocks.parse.mockResolvedValueOnce(batch).mockResolvedValueOnce(preview('a.csv', 1, 'USD'));
  renderImport();
  const file = new File(['fake'], 'a.csv');
  await userEvent.upload(screen.getByLabelText('Statement files'), file);
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  await userEvent.click(await screen.findByText('Change file setup'));
  await userEvent.selectOptions(screen.getByLabelText('Statement type for a.csv'), 'credit_card');
  await userEvent.type(screen.getByLabelText('Account for a.csv'), 'Card');
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  await waitFor(() => expect(mocks.parse).toHaveBeenLastCalledWith([file], 1, 'auto', 'Card', 'credit_card'));
});

test('missing owner requires an explicit choice and a parse failure leaves the file editable', async () => {
  mocks.personId = null;
  mocks.parse.mockRejectedValueOnce(new Error('parse failed'));
  renderImport();
  await userEvent.upload(screen.getByLabelText('Statement files'), new File(['fake'], 'file.xlsx'));
  const review = screen.getByRole('button', { name: 'Review all files' });
  expect(review).toBeDisabled();
  await userEvent.selectOptions(screen.getByLabelText('Owner for file.xlsx'), '2');
  await userEvent.click(review);
  expect(await screen.findByRole('alert')).toHaveTextContent(/read one or more files/);
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Check file settings'));
  expect(screen.getByLabelText('Owner for file.xlsx')).toHaveValue('2');
  expect(review).toBeEnabled();
});

test('typing filters known categories, supports keyboard selection and saves only the chosen value', async () => {
  await reviewTwoFiles(preview('second.csv', 2, 'USD').files[0]);
  const combo = screen.getByRole('combobox', { name: 'Category for first.csv row 1' });
  await userEvent.clear(combo);
  await userEvent.type(combo, 'rOc');
  expect(await screen.findByRole('option', { name: 'Groceries' })).toBeVisible();
  expect(screen.queryByRole('option', { name: 'Transport' })).not.toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'rOc' })).not.toBeInTheDocument();
  await userEvent.keyboard('{Escape}');
  expect(combo).toHaveAttribute('aria-expanded', 'false');
  expect(combo).toHaveValue('rOc');
  await userEvent.keyboard('e{ArrowDown}');
  const option = screen.getByRole('option', { name: 'Groceries' });
  expect(combo).toHaveAttribute('aria-activedescendant', option.id);
  await userEvent.keyboard('{Enter}');
  expect(combo).toHaveFocus();
  expect(combo).toHaveValue('Groceries');
  expect(combo).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(screen.getByRole('button', { name: /Import 2 reviewed/ }));
  await waitFor(() => expect(mocks.commit.mock.calls[0][0][0].rows[0].category).toBe('Groceries'));
  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('1 transaction imported'));
});

test('staged files keep a separate fallback configuration', async () => {
  mocks.staged.mockResolvedValueOnce(preview('staged.csv', 2, 'EUR'));
  renderImport('/import?staged');
  await userEvent.click(screen.getByText('Fallback settings'));
  await userEvent.selectOptions(screen.getByLabelText('Staged file owner'), '2');
  await userEvent.selectOptions(screen.getByLabelText('Staged statement type'), 'bank');
  await userEvent.selectOptions(screen.getByLabelText('Staged statement currency'), 'EUR');
  await userEvent.click(screen.getByRole('button', { name: 'Review staged files' }));
  expect(await screen.findByText('EUR')).toBeVisible();
  expect(mocks.staged).toHaveBeenCalledWith(2, 'EUR', 'bank');
  expect(mocks.parse).not.toHaveBeenCalled();
});

test('selecting a checklist destination leaves the statement balance alone', async () => {
  const batch = preview('rewards.csv', 1, 'USD');
  batch.files[0].checklist_items = [{ id: 'a1', name: 'Cashback' }, { id: 'a2', name: 'Miles' }];
  mocks.parse.mockResolvedValueOnce(batch);
  mocks.commit.mockResolvedValueOnce({ imported: 1 });
  renderImport();
  await userEvent.upload(screen.getByLabelText('Statement files'), new File(['fake'], 'rewards.csv'));
  await userEvent.click(screen.getByRole('button', { name: 'Review all files' }));
  await userEvent.selectOptions(await screen.findByLabelText('Checklist item for rewards.csv'), 'a2');
  await userEvent.click(screen.getByRole('button', { name: 'Import 1 reviewed row' }));
  await waitFor(() => expect(mocks.commit).toHaveBeenCalled());
  const [statement] = mocks.commit.mock.calls[0][0];
  expect(statement.checklist_id).toBe('a2');
  expect(statement.account_id).toBeUndefined();
});
