import { useId, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, Check } from 'lucide-react';
import { usePersona } from '@/lib/persona';
import { parseBatch, commitBatch, parseStaged } from '@/lib/planning-api';
import { getCategories, getOllamaStatus } from '@/lib/api';
import { PageHeader, Surface } from '@/components/calm';
import './ImportBatch.css';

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
  if (row.selected === false) return {};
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
    <td data-label="Import">
      <input type="checkbox" aria-label={'Import ' + label} checked={row.selected !== false}
        onChange={(e) => update({ selected: e.target.checked })} />
    </td>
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
      {row.state === 'pending' && <small>Pending · excluded from spending</small>}
    </td>
    <td data-label="Amount">
      <input type="number" step="0.01" aria-label={'Amount for ' + label} {...attributes('amount')} value={row.amount ?? ''}
        onChange={(e) => update({ amount: e.target.value === '' ? '' : Number(e.target.value) })} />
      {error('amount')}
    </td>
    <td data-label="Currency">
      <select aria-label={'Currency for ' + label} {...attributes('currency')} value={row.currency || ''}
        onChange={(e) => update({ currency: e.target.value, currency_source: 'manual' })}>
        <option value="">Choose</option>
        {currencies.map((currency) => <option key={currency}>{currency}</option>)}
      </select>
      {error('currency')}
    </td>
    <td data-label="Category" className="import-category">
      <div>
        <WrappedField aria-label={'Category for ' + label} placeholder="Category" value={row.category}
          onChange={(e) => update({ category: e.target.value.replace(/[\r\n]+/g, ' ') })} />
        {categories.length > 0 && (
          <select aria-label={'Choose existing category for ' + label} title="Choose existing category"
            value="" onChange={(e) => update({ category: e.target.value })}>
            <option value="" disabled> </option>
            {categories.map((name) => <option key={name}>{name}</option>)}
          </select>
        )}
      </div>
    </td>
    <td data-label="In spending">
      <input type="checkbox" aria-label={'Include ' + label + ' in spending'} checked={Boolean(row.included)}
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
  const [dragOver, setDragOver] = useState(false);
  const [fileWarning, setFileWarning] = useState('');
  const [bulkCurrency, setBulkCurrency] = useState('USD');
  const [currencyScope, setCurrencyScope] = useState('selected');
  const [uploads, setUploads] = useState([]);
  const [preview, setPreview] = useState(null);
  const [page, setPage] = useState(0);
  const [params] = useSearchParams();
  const [stagedOwner, setStagedOwner] = useState(personId ?? people[0]?.id ?? '');
  const [stagedSource, setStagedSource] = useState('auto');
  const [stagedCurrency, setStagedCurrency] = useState('auto');
  const parse = useMutation({ mutationFn: async () => {
    const groups = new Map();
    uploads.forEach((upload) => {
      const key = JSON.stringify([upload.personId, upload.currency, upload.account, upload.source]);
      if (!groups.has(key)) groups.set(key, { ...upload, files: [] });
      groups.get(key).files.push(upload.file);
    });
    const results = await Promise.all(Array.from(groups.values()).map((upload) => parseBatch(upload.files, upload.personId, upload.currency, upload.account, upload.source)));
    return { files: results.flatMap((result) => result.files), warnings: results.flatMap((result) => result.warnings || []) };
  }, onSuccess: (result) => { setPreview(result); setPage(0); setCurrencyScope('selected'); } });
  const staged = useMutation({ mutationFn: () => parseStaged(Number(stagedOwner), stagedCurrency, stagedSource), onSuccess: (result) => { setPreview(result); setPage(0); setCurrencyScope('selected'); } });
  const reviewFiles = preview?.files.filter((file) => !file.already_imported) ?? [];
  const selectedFiles = reviewFiles.filter((file) => file.rows.some((row) => row.selected !== false));
  const commit = useMutation({
    mutationFn: () => commitBatch(selectedFiles.map(({ preview_id, person_id, account_key, balanceChoice, rows }) => ({
      preview_id, person_id, account_key,
      ...(balanceChoice === 'skip' ? { skip_balance: true } : balanceChoice ? { account_id: Number(balanceChoice) } : {}),
      rows: rows.filter((row) => row.selected !== false).map(({ selected, ...row }) => {
        void selected;
        return row;
      }),
    }))),
    onSuccess: () => {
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
  const allRows = reviewFiles.flatMap((file) => file.rows.map((row) => ({ row, file })));
  const selected = allRows.filter(({ row }) => row.selected !== false);
  const currencyRows = selected.filter(({ file }) => currencyScope === 'selected' || file.preview_id === currencyScope);
  const categoryOptions = Array.from(new Set([...(knownCategories.data || []).map((item) => item.name), ...allRows.map(({ row }) => row.category)].filter(Boolean))).sort();
  const applyCurrency = () => setPreview((current) => ({ ...current, files: current.files.map((file) => file.already_imported || (currencyScope !== 'selected' && file.preview_id !== currencyScope) ? file : { ...file, rows: file.rows.map((row) => row.selected === false ? row : { ...row, currency: bulkCurrency, currency_source: 'manual' }) }) }));
  const addFiles = (files) => {
    const incoming = Array.from(files || []);
    const supported = incoming.filter((file) => /\.(csv|tsv|xlsx|xls)$/i.test(file.name));
    setFileWarning(supported.length !== incoming.length ? 'Choose CSV, TSV or Excel statements. Other file types were not added.' : '');
    setUploads((current) => [...current, ...supported.map((file) => ({ file, personId: personId ?? people[0]?.id ?? '', currency: 'auto', source: 'auto', account: '' }))]);
  };
  const unknownSource = selectedFiles.some((file) => ['auto', 'unknown', ''].includes(file.source || ''));
  const ambiguousSource = selectedFiles.some((file) => needsTypeCheck(file) && !file.typeReviewed);
  const invalid = unknownSource || ambiguousSource || selected.some(({ row }) => Object.values(rowErrors(row)).some(Boolean));
  const updateFile = (id, patch) => setPreview((current) => ({ ...current, files: current.files.map((file) => file.preview_id === id ? { ...file, ...patch } : file) }));
  const busy = parse.isPending || commit.isPending || staged.isPending;
  const stagedSection = params.has('staged') && <Surface title="Review files from your sources"><p className="calm-note">Source-configured ownership and accounts stay attached. Choose a fallback owner for sources that do not specify one.</p><div className="calm-actions"><label className="calm-search-label">Fallback owner<select aria-label="Staged file owner" value={stagedOwner} onChange={(e) => setStagedOwner(e.target.value)}><option value="">Choose owner</option>{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><label className="calm-search-label">Fallback statement type<select aria-label="Staged statement type" value={stagedSource} onChange={(e) => setStagedSource(e.target.value)}><option value="auto">Detect from statement</option><option value="bank">Bank account</option><option value="credit_card">Credit card</option><option value="amazon">Amazon</option></select></label><label className="calm-search-label">Fallback currency<select aria-label="Staged statement currency" value={stagedCurrency} onChange={(e) => setStagedCurrency(e.target.value)}><option value="auto">Detect from statement</option>{currencies.map((currency) => <option key={currency}>{currency}</option>)}</select></label><button className="calm-button" disabled={busy || !stagedOwner} onClick={() => staged.mutate()}>{staged.isPending ? 'Reading source files…' : 'Review staged files'}</button></div>{staged.isError && <p role="alert" className="calm-error">Could not read the staged files. Pull latest in Sources and check the owner configuration.</p>}</Surface>;
  const restart = () => { setPreview(null); setUploads([]); parse.reset(); commit.reset(); };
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
    {!preview ? <>{stagedSection}<Surface><label className="calm-upload" onDragOver={(event) => { event.preventDefault(); if (!busy) setDragOver(true); }} onDragLeave={() => setDragOver(false)} onDrop={(event) => { event.preventDefault(); setDragOver(false); if (!busy) addFiles(event.dataTransfer.files); }} style={dragOver ? { outline: '2px solid var(--persona-solid)', outlineOffset: 4 } : undefined}><FileUp size={30} aria-hidden /><strong>Drop files here or choose files</strong><span>CSV, TSV or Excel</span><input aria-label="Statement files" type="file" accept=".csv,.xlsx,.xls,.tsv" multiple disabled={busy} onChange={(e) => { addFiles(e.target.files); e.target.value = ''; }} /></label>{fileWarning && <p role="alert" className="calm-error">{fileWarning}</p>}<p className="calm-note" aria-live="polite">{parserStatus.data?.ok ? 'Local parser ready' : parse.isError && !parserStatus.isPending ? 'For unfamiliar layouts, check that Ollama is running on this device.' : null}</p></Surface>{uploads.length > 0 && <Surface title={`${uploads.length} files to review`}>{uploads.map((upload, index) => <div className="calm-upload-file" key={`${upload.file.name}-${index}`}><strong>{upload.file.name}</strong><div className="calm-form-grid"><label>Owner<select aria-label={`Owner for ${upload.file.name}`} value={upload.personId} onChange={(e) => updateUpload(index, { personId: Number(e.target.value) })}><option value="">Choose owner</option>{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select></label><label>Statement type<select aria-label={`Statement type for ${upload.file.name}`} value={upload.source} onChange={(e) => updateUpload(index, { source: e.target.value })}><option value="auto">Detect statement type</option><option value="bank">Bank account</option><option value="credit_card">Credit card</option><option value="amazon">Amazon</option></select></label><label>Account<input aria-label={`Account for ${upload.file.name}`} value={upload.account} onChange={(e) => updateUpload(index, { account: e.target.value })} placeholder="e.g. Household checking" /></label><label>Currency<select aria-label={`Currency for ${upload.file.name}`} value={upload.currency} onChange={(e) => updateUpload(index, { currency: e.target.value })}><option value="auto">Detect from statement</option>{currencies.map((currency) => <option key={currency}>{currency}</option>)}</select></label></div></div>)}<button className="calm-button" disabled={busy || uploads.some((upload) => !upload.personId)} onClick={() => parse.mutate()}>{parse.isPending ? 'Reading your statements…' : 'Review all files'}</button></Surface>}</> : <>
      <Surface title="Statements">
        {preview.files.map((file) => (
          <div className="calm-row" key={file.preview_id}>
            <div>
              <strong>{file.filename}</strong>
              <p className="calm-note">
                Owner: {people.find((person) => person.id === file.person_id)?.name || 'Person ' + file.person_id}
                {' · '}{file.account_key || 'No account specified'} · {file.source === 'credit_card' ? 'Credit card' : file.source || 'Unknown type'}
              </p>
              {selectedFiles.includes(file) && file.balance_accounts && (
                <label className="calm-search-label">Balance account
                  <select aria-label={'Balance account for ' + file.filename} disabled={busy}
                    value={file.balanceChoice || ''}
                    onChange={(e) => updateFile(file.preview_id, { balanceChoice: e.target.value })}>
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
              {selectedFiles.includes(file) && !file.rows.some(row => row.balance != null && row.state !== 'pending') &&
                <p className="calm-note">No posted running balance. Only transactions will be saved.</p>}
              {file.warnings?.map((warning, i) => <p className="calm-note" key={i}>{warning}</p>)}
              {selectedFiles.includes(file) && needsTypeCheck(file) && (
                <label className="calm-check">
                  <input type="checkbox" checked={Boolean(file.typeReviewed)} onChange={(e) => updateFile(file.preview_id, { typeReviewed: e.target.checked })} />
                  I checked the statement type. Positive bank amounts are income and positive card amounts are refunds.
                </label>
              )}
            </div>
            <span>{file.already_imported ? 'Already imported' : !file.rows.length ? 'No rows' :
              !selectedFiles.includes(file) ? 'Skipped' : file.rows.filter((row) => row.selected !== false).length + ' of ' + file.rows.length + ' selected'}</span>
          </div>
        ))}
        {preview.warnings?.filter((warning) => !fileWarnings.has(warning)).map((warning, i) => (
          <p className="calm-note" key={i}>{warning}</p>
        ))}
      </Surface>
      <Surface title="Your combined review">
        {allRows.length > 0 && <>
          <div className="calm-actions import-currency">
            <label className="calm-search-label">Apply to
              <select aria-label="Currency scope" value={currencyScope} onChange={(e) => setCurrencyScope(e.target.value)}>
                <option value="selected">All selected rows</option>
                {reviewFiles.map((file) => <option key={file.preview_id} value={file.preview_id}>{file.filename}</option>)}
              </select>
            </label>
            <label className="calm-search-label">Currency
              <select aria-label="Review currency" value={bulkCurrency} onChange={(e) => setBulkCurrency(e.target.value)}>
                {currencies.map((code) => <option key={code}>{code}</option>)}
              </select>
            </label>
            <button type="button" className="calm-button secondary" disabled={busy || !currencyRows.length} onClick={applyCurrency}>
              Apply currency to {currencyRows.length} selected {currencyRows.length === 1 ? 'row' : 'rows'}
            </button>
            <small>Amounts stay unchanged.</small>
          </div>
          <p className="calm-note">Uncheck Import to skip a row. Uncheck In spending to save it without counting it in totals.</p>
          <div className="import-review">
            <table aria-label="Statement rows">
              <thead><tr>
                {['Import', 'Date', 'Description', 'Amount', 'Currency', 'Category', 'In spending'].map((title) => (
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
        </>}
        {allRows.length > 50 && (
          <div className="calm-actions">
            <button className="calm-button secondary" disabled={page === 0} onClick={() => setPage((value) => value - 1)}>Previous rows</button>
            <span>Rows {page * 50 + 1}-{Math.min(allRows.length, (page + 1) * 50)} of {allRows.length}</span>
            <button className="calm-button secondary" disabled={(page + 1) * 50 >= allRows.length} onClick={() => setPage((value) => value + 1)}>Next rows</button>
          </div>
        )}
        {invalid && <p role="alert" className="calm-error">
          {unknownSource ? 'Choose the statement type in file setup or skip its rows.' :
            ambiguousSource ? 'Confirm the statement type above.' : 'Check the highlighted fields in the selected rows.'}
        </p>}
        <div className="calm-actions">
          <button className="calm-button" disabled={busy || invalid || !selected.length} onClick={() => commit.mutate()}>
            {commit.isPending ? 'Saving…' : 'Import ' + selected.length + ' reviewed ' + (selected.length === 1 ? 'row' : 'rows')}
          </button>
          <button className="calm-button secondary" disabled={busy} onClick={() => { setPreview(null); parse.reset(); commit.reset(); }}>Change file setup</button>
        </div>
      </Surface>
    </>}
    {parse.isError && <p className="calm-error" role="alert">Couldn’t read one or more files. Check their formats and owners.</p>}
    {commit.isError && <p className="calm-error" role="alert">Couldn’t save the review. Check currencies and file warnings, then try again.</p>}
  </div>;
}
