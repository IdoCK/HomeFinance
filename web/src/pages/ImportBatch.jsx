import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ChevronLeft, ChevronRight, Import } from 'lucide-react';
import { toast } from 'sonner';
import ImportCategory from './ImportCategory';
import { ImportDropzone, ImportFile, ImportSettings } from './ImportFiles';
import { usePersona } from '@/lib/persona';
import { parseBatch, commitBatch, parseStaged } from '@/lib/planning-api';
import { getCategories, getOllamaStatus } from '@/lib/api';
import { PageHeader, Surface } from '@/components/calm';
import './ImportBatch.css';
import './ImportControls.css';

const currencies = ['USD', 'ILS', 'EUR', 'GBP', 'CAD', 'AUD', 'CHF', 'JPY'];
const balanceMessages = {
  unlinked: 'No unique account match. Review balances in Net Worth.',
  incomplete: 'Only complete posted statements can update balances.',
  inconsistent: 'Running balances could not be reconciled.',
  edited: 'Edited statement values were skipped for balances.',
  unsupported: 'This statement type cannot update balances.',
  preserved: 'Existing balances were preserved.',
};

function rowErrors(row) {
  const parsed = new Date(`${row.date}T00:00:00Z`);
  return {
    date: !/^\d{4}-\d{2}-\d{2}$/.test(row.date || '') || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== row.date ? 'Choose a valid transaction date.' : '',
    description: !String(row.description || '').trim() ? 'Enter a description.' : '',
    amount: row.amount == null || row.amount === '' || !Number.isFinite(Number(row.amount)) ? 'Enter a valid amount.' : '',
    currency: !currencies.includes(row.currency) ? 'Choose the statement currency.' : '',
  };
}
function needsTypeCheck(file) {
  return file.warnings?.some((warning) => /generic|statement type|bank or.*card/i.test(warning));
}

function WrappedField({ value, ...props }) {
  // Matching grid layers grow the editor as text wraps, including on resize.
  return <div className="import-editor">
    <span aria-hidden="true">{value || props.placeholder}{' '}</span>
    <textarea rows={1} value={value || ''} {...props} />
  </div>;
}

function RowReview({ row, file, update, categories }) {
  const label = file.filename + ' row ' + row.row_id;
  const id = useId();
  const errors = rowErrors(row);
  const attributes = (field) => ({
    'aria-invalid': errors[field] ? true : undefined,
    'aria-describedby': errors[field] ? id + '-' + field : undefined,
  });
  const error = (field) => errors[field] && (
    <p className="calm-field-error" id={id + '-' + field}>{label}: {errors[field]}</p>
  );
  return <tr>
    <td data-label="Date">
      <input type="date" aria-label={'Date for ' + label} {...attributes('date')} value={row.date || ''}
        onChange={(e) => update({ date: e.target.value })} />
      {error('date')}
    </td>
    <td data-label="Description" className="import-description">
      <WrappedField aria-label={'Description for ' + label} {...attributes('description')} value={row.description}
        onChange={(e) => update({ description: e.target.value })} />
      {error('description')}
      <small>{file.filename} · {row.provenance?.sheet && row.provenance.sheet + ' · '}Row {row.provenance?.row_number ?? row.row_id}</small>
      {row.duplicate_candidate && <small>Possible overlap</small>}
      {row.state === 'pending' && <small>Pending · excluded from totals</small>}
    </td>
    <td data-label="Amount">
      <input type="number" step="0.01" aria-label={'Amount for ' + label} {...attributes('amount')} value={row.amount ?? ''}
        onChange={(e) => update({ amount: e.target.value === '' ? '' : Number(e.target.value) })} />
      {error('amount')}
    </td>
    <td data-label="Currency">
      {currencies.includes(row.currency) && row.currency_source !== 'manual'
        ? <span className="import-code">{row.currency}</span>
        : <select aria-label={'Currency for ' + label} {...attributes('currency')} value={row.currency || ''}
        onChange={(e) => update({ currency: e.target.value, currency_source: 'manual' })}>
        <option value="">Choose</option>
        {currencies.map((currency) => <option key={currency}>{currency}</option>)}
      </select>}
      {error('currency')}
    </td>
    <td data-label="Category" className="import-category">
      <ImportCategory label={label} categories={categories} value={row.category}
        onChange={category => update({ category })} />
    </td>
    <td data-label="Count in totals">
      <input type="checkbox" aria-label={'Include ' + label + ' in totals'} checked={row.state !== 'pending' && row.included !== false}
        disabled={row.state === 'pending'} title={row.state === 'pending' ? 'Pending activity is excluded until posted.' : undefined}
        onChange={(e) => update({ included: e.target.checked })} />
    </td>
  </tr>;
}

export default function ImportBatch() {
  const { personId, people } = usePersona();
  const client = useQueryClient();
  const parserStatus = useQuery({ queryKey: ['ollama-status'], queryFn: getOllamaStatus, staleTime: 60_000, retry: false });
  const knownCategories = useQuery({ queryKey: ['categories'], queryFn: () => getCategories(), staleTime: 60_000, retry: false });
  const nextId = useRef(0);
  const [showSettings, setShowSettings] = useState(false);
  const [fileWarning, setFileWarning] = useState('');
  const table = useRef(null);
  const [uploads, setUploads] = useState([]);
  const [preview, setPreview] = useState(null);
  const [page, setPage] = useState(0);
  const [params] = useSearchParams();
  const [fallback, setFallback] = useState({ personId: personId ?? '', currency: 'auto', source: 'auto' });
  const showPreview = result => {
    setPreview(result);
    setPage(0);
    toast.success('Statements ready for review');
  };
  const parse = useMutation({ mutationFn: async () => {
    const groups = new Map();
    uploads.forEach((upload) => {
      const key = JSON.stringify([upload.personId, upload.currency, upload.account, upload.source]);
      if (!groups.has(key)) groups.set(key, { ...upload, files: [] });
      groups.get(key).files.push(upload.file);
    });
    const results = await Promise.all(Array.from(groups.values()).map((upload) => parseBatch(upload.files, upload.personId, upload.currency, upload.account, upload.source)));
    return { files: results.flatMap((result) => result.files), warnings: results.flatMap((result) => result.warnings || []) };
  }, onSuccess: showPreview, onError: () => toast.error('Couldn’t read the statements. Check file settings.') });
  const staged = useMutation({
    mutationFn: () => parseStaged(Number(fallback.personId), fallback.currency, fallback.source),
    onSuccess: showPreview,
    onError: () => toast.error('Couldn’t read the staged files.'),
  });
  const newFiles = preview?.files.filter(file => !file.already_imported && file.rows.length > 0) ?? [];
  const commit = useMutation({
    mutationFn: () => commitBatch(newFiles.map(({ preview_id, person_id, account_key, balanceChoice, checklistChoice, rows }) => ({
      preview_id, person_id, account_key,
      ...(checklistChoice ? { checklist_id: checklistChoice } : {}),
      ...(balanceChoice === 'skip' ? { skip_balance: true } : balanceChoice ? { account_id: Number(balanceChoice) } : {}),
      rows,
    }))),
    onError: () => toast.error('Couldn’t save the review. Check currencies and file warnings.'),
    onSuccess: ({ imported }) => {
      toast.success(`${imported} transaction${imported === 1 ? '' : 's'} imported`);
      client.invalidateQueries({ queryKey: ['categories'] });
      client.invalidateQueries({ queryKey: ['planning'] });
      client.invalidateQueries({ queryKey: ['transactions'] });
      client.invalidateQueries({ queryKey: ['home'] });
      client.invalidateQueries({ queryKey: ['networth'] });
      client.invalidateQueries({ queryKey: ['account-history'] });
      client.invalidateQueries({ queryKey: ['sources', 'staged'] });
    },
  });
  const updateUpload = (index, patch) => setUploads((current) => current.map((upload, i) => i === index ? { ...upload, ...patch } : upload));
  const updateRow = (previewId, rowId, patch) => setPreview((current) => ({ ...current, files: current.files.map((file) => file.preview_id === previewId ? { ...file, rows: file.rows.map((row) => row.row_id === rowId ? { ...row, ...patch } : row) } : file) }));
  const allRows = newFiles.flatMap((file) => file.rows.map((row) => ({ row, file })));
  const categoryOptions = Array.from(new Set([...(knownCategories.data || []).map((item) => item.name), ...allRows.map(({ row }) => row.category)].filter(Boolean))).sort();
  const paging = useRef(false);
  const turnPage = delta => {
    paging.current = true;
    setPage(current => current + delta);
  };
  useLayoutEffect(() => {
    if (!paging.current) return;
    paging.current = false;
    table.current?.scrollIntoView?.({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  }, [page]);
  const addFiles = (files) => {
    const incoming = Array.from(files || []);
    const supported = incoming.filter((file) => /\.(csv|tsv|xlsx|xls)$/i.test(file.name));
    setFileWarning(supported.length !== incoming.length ? 'Choose CSV, TSV or Excel statements. Other file types were not added.' : '');
    if (supported.length !== incoming.length) toast.warning('Unsupported files skipped');
    if (!supported.length) return;
    const additions = supported.map(file => ({
      id: nextId.current++, file, personId: personId ?? '', currency: 'auto', source: 'auto', account: '',
    }));
    setUploads(current => [...current, ...additions]);
    toast.success(`${additions.length} file${additions.length === 1 ? '' : 's'} added`);
  };
  const removeFile = id => {
    setUploads(current => current.filter(upload => upload.id !== id));
    setFileWarning('');
    parse.reset();
    toast('File removed');
  };
  const unknownSource = newFiles.some((file) => ['auto', 'unknown', ''].includes(file.source || ''));
  const ambiguousSource = newFiles.some((file) => needsTypeCheck(file) && !file.typeReviewed);
  const invalid = unknownSource || ambiguousSource || allRows.some(({ row }) => Object.values(rowErrors(row)).some(Boolean));
  const updateFile = (id, patch) => setPreview((current) => ({ ...current, files: current.files.map((file) => file.preview_id === id ? { ...file, ...patch } : file) }));
  const busy = parse.isPending || commit.isPending || staged.isPending;
  const stagedSection = params.has('staged') && <Surface title="Review files from your sources">
    <p className="calm-note">Source settings take priority. Fallbacks apply only to missing details.</p>
    <details open={!fallback.personId || showSettings}>
      <summary>Fallback settings</summary>
      <fieldset disabled={busy}>
        <ImportSettings currencies={currencies} people={people} owner={fallback.personId} source={fallback.source}
          currency={fallback.currency} update={patch => setFallback(current => ({ ...current, ...patch }))} />
      </fieldset>
    </details>
    <button className="calm-button" disabled={busy || !fallback.personId} onClick={() => staged.mutate()}>
      {staged.isPending ? 'Reading source files…' : 'Review staged files'}
    </button>
    {staged.isError && <p role="alert" className="calm-error">Could not read the staged files. Pull latest in Sources and check the owner configuration.</p>}
  </Surface>;
  const changeSetup = () => {
    setPreview(null);
    setShowSettings(true);
    setFileWarning('');
    parse.reset();
    staged.reset();
    commit.reset();
  };
  const restart = () => { changeSetup(); setShowSettings(false); setUploads([]); };
  if (commit.isSuccess) return (
    <div className="calm-page">
      <PageHeader title="Import complete" />
      <Surface>
        <Check size={28} aria-hidden />
        <p role="status">
          {commit.data.imported} {commit.data.imported === 1 ? 'transaction' : 'transactions'} imported.
          {commit.data.skipped_files > 0 && ' Previously imported files skipped: ' + commit.data.skipped_files}
          {commit.data.balances_recorded > 0 && ` ${commit.data.balances_recorded} dated balance${commit.data.balances_recorded === 1 ? '' : 's'} recorded.`}
        </p>
        {commit.data.balance_skips?.map(reason => <p className="calm-note" key={reason}>{balanceMessages[reason]}</p>)}
        <div className="calm-actions">
          {commit.data.balance_skips?.includes('unlinked') && <Link className="calm-link" to="/networth">Open Net Worth</Link>}
          <Link className="calm-button" to="/transactions">View transactions</Link>
          <button className="calm-button secondary" onClick={restart}>Import more statements</button>
        </div>
      </Surface>
    </div>
  );
  const fileWarnings = new Set(preview?.files.flatMap((file) => file.warnings ?? []));
  return <div className="calm-page import-batch">
    <PageHeader title="Import statements" action={<Link className="calm-link" to="/sources">Back to Sources</Link>} />
    {!preview ? <>
      {stagedSection}
      <Surface>
        <ImportDropzone busy={busy} addFiles={addFiles} populated={uploads.length > 0}>
          {uploads.map((upload, index) => <ImportFile currencies={currencies} key={upload.id} upload={upload} people={people}
            busy={busy} reading={parse.isPending} showSettings={showSettings}
            update={patch => updateUpload(index, patch)} remove={() => removeFile(upload.id)} />)}
        </ImportDropzone>
        {fileWarning && <p role="alert" className="calm-error">{fileWarning}</p>}
        <p className="calm-note" aria-live="polite">
          {parserStatus.data?.ok ? 'Local parser ready' : parse.isError && !parserStatus.isPending
            ? 'For unfamiliar layouts, check that Ollama is running on this device.' : null}
        </p>
        {uploads.length > 0 && <div className="import-queue">
          <div className="calm-actions">
            <button className="calm-button" disabled={busy || uploads.some(upload => !upload.personId)}
              onClick={() => parse.mutate()}>{parse.isPending ? 'Reading statements…' : 'Review all files'}</button>
            <small>{uploads.length} {uploads.length === 1 ? 'file' : 'files'} · Review before saving</small>
          </div>
        </div>}
      </Surface>
    </> : <>
      {allRows.length > 0 && <Surface>
          <div className="import-review" ref={table}>
            <table aria-label="Statement rows">
              <thead><tr>
                {['Date', 'Description', 'Amount', 'Currency', 'Category', 'Count in totals'].map((title) => (
                  <th key={title} scope="col">{title}</th>
                ))}
              </tr></thead>
              <tbody>
                {allRows.slice(page * 50, page * 50 + 50).map(({ row, file }) => (
                  <RowReview key={file.preview_id + '-' + row.row_id} row={row} file={file} categories={categoryOptions}
                    update={(patch) => updateRow(file.preview_id, row.row_id, patch)} />
                ))}
              </tbody>
            </table>
          </div>
        <div className="import-footer">
          <div className="import-pages">
            <button type="button" aria-label="Previous rows" disabled={page === 0 || busy} onClick={() => turnPage(-1)}>
              <ChevronLeft strokeWidth={3} size={24} aria-hidden />
            </button>
            <span aria-live="polite">Rows {page * 50 + 1}–{Math.min(allRows.length, (page + 1) * 50)} of {allRows.length}</span>
            <button type="button" aria-label="Next rows" disabled={(page + 1) * 50 >= allRows.length || busy} onClick={() => turnPage(1)}>
              <ChevronRight strokeWidth={3} size={24} aria-hidden />
            </button>
          </div>
          <button className="calm-button import-save" disabled={busy || invalid} onClick={() => commit.mutate()}>
            <Import size={20} strokeWidth={2.25} aria-hidden />
            {commit.isPending ? 'Saving…' : 'Import ' + allRows.length + ' reviewed ' + (allRows.length === 1 ? 'row' : 'rows')}
          </button>
        </div>
        {invalid && <p role="alert" className="calm-error">
          {unknownSource ? 'Choose the statement type in file setup.' :
            ambiguousSource ? 'Confirm the statement type under Statements below.' : 'Check the highlighted transaction fields.'}
        </p>}
      </Surface>}
      <Surface title="Statements">
        {preview.files.map((file) => (
          <div className="calm-row" key={file.preview_id}>
            <div>
              <strong>{file.filename}</strong>
              <p className="calm-note">
                Owner: {people.find((person) => person.id === file.person_id)?.name || 'Person ' + file.person_id}
                {' · '}{file.account_key || 'No account specified'} · {file.source === 'credit_card' ? 'Credit card' : file.source || 'Unknown type'}
              </p>
              {newFiles.includes(file) && file.balance_accounts && (
                <label className="calm-search-label">Balance account
                  <select aria-label={'Balance account for ' + file.filename} disabled={busy}
                    value={file.balanceChoice || ''}
                    onChange={(e) => updateFile(file.preview_id, { balanceChoice: e.target.value, checklistChoice: undefined })}>
                    <option value="">{file.matched_account_id
                      ? 'Automatic · ' + file.balance_accounts.find(a => a.id === file.matched_account_id)?.name
                      : 'No match · choose an account'}</option>
                    {file.balance_accounts.map(account => (
                      <option key={account.id} value={account.id}>
                        {account.name} · {account.currency}{account.person_id == null ? ' · Shared' : ''}
                      </option>
                    ))}
                    <option value="skip">Transactions only</option>
                  </select>
                  {!file.balanceChoice && !file.matched_account_id &&
                    <small>Without a match, only transactions will be saved.</small>}
                  {file.account_key && file.balanceChoice && file.balanceChoice !== 'skip' &&
                    <small>Remember this link for {file.account_key}.</small>}
                </label>
              )}
              {newFiles.includes(file) && !file.rows.some(row => row.balance != null && row.state !== 'pending') &&
                <p className="calm-note">No posted running balance. Only transactions will be saved.</p>}
              {newFiles.includes(file) && file.checklist_items?.length > 0 &&
                (!file.balance_accounts || file.balanceChoice === 'skip' || (!file.balanceChoice && !file.matched_account_id)) && (
                <label className="calm-search-label">Monthly checklist
                  <select aria-label={'Checklist item for ' + file.filename} disabled={busy}
                    value={file.checklistChoice ?? file.matched_checklist_id ?? ''}
                    onChange={event => updateFile(file.preview_id, { checklistChoice: event.target.value })}>
                    {!file.matched_checklist_id && <option value="">No match · choose an item</option>}
                    {file.checklist_items.map(item => <option key={item.id} value={item.id}>
                      {item.name}{item.id === file.matched_checklist_id ? ' · Automatic' : ''}
                    </option>)}
                    <option value="skip">Leave checklist unchanged</option>
                  </select>
                </label>
              )}
              {file.warnings?.map((warning, i) => <p className="calm-note" key={i}>{warning}</p>)}
              {newFiles.includes(file) && needsTypeCheck(file) && (
                <label className="calm-check">
                  <input type="checkbox" checked={Boolean(file.typeReviewed)} onChange={(e) => updateFile(file.preview_id, { typeReviewed: e.target.checked })} />
                  I checked the statement type. Positive bank amounts are income and positive card amounts are refunds.
                </label>
              )}
            </div>
            <span>{file.already_imported ? 'Already imported' : !file.rows.length ? 'No rows' :
              file.rows.length + (file.rows.length === 1 ? ' transaction' : ' transactions')}</span>
          </div>
        ))}
        {preview.warnings?.filter((warning) => !fileWarnings.has(warning)).map((warning, i) => (
          <p className="calm-note" key={i}>{warning}</p>
        ))}
        <button className="calm-button secondary" disabled={busy} onClick={changeSetup}>Change file setup</button>
      </Surface>
    </>}
    {parse.isError && <p className="calm-error" role="alert">Couldn’t read one or more files. Check their formats and owners.</p>}
    {commit.isError && <p className="calm-error" role="alert">Couldn’t save the review. Check currencies and file warnings, then try again.</p>}
  </div>;
}
