import { Presence } from '@radix-ui/react-presence';
import { useId, useState } from 'react';
import { Check, ChevronDown, FileSpreadsheet, Upload, LoaderCircle, X } from 'lucide-react';

const types = { bank: 'Bank account', credit_card: 'Credit card', amazon: 'Amazon' };

export function ImportSettings({ currencies, people, owner, source, currency, update, filename, account }) {
  const staged = filename == null;
  return <div className="import-settings">
    <label>{staged ? 'Fallback owner' : 'Owner'}
      <select aria-label={staged ? 'Staged file owner' : 'Owner for ' + filename} value={owner}
        onChange={event => update({ personId: Number(event.target.value) || '' })}>
        <option value="">Choose owner</option>
        {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
      </select>
    </label>
    <label>{staged ? 'Fallback statement type' : 'Statement type'}
      <select aria-label={staged ? 'Staged statement type' : 'Statement type for ' + filename}
        value={source} onChange={event => update({ source: event.target.value })}>
        <option value="auto">Detect from statement</option>
        {Object.entries(types).map(([key, type]) => <option key={key} value={key}>{type}</option>)}
      </select>
    </label>
    {!staged && <label>Account label
      <input aria-label={'Account for ' + filename} value={account} placeholder="Optional"
        onChange={event => update({ account: event.target.value })} />
    </label>}
    <label>Fallback currency
      <select aria-label={staged ? 'Staged statement currency' : 'Currency for ' + filename}
        value={currency} onChange={event => update({ currency: event.target.value })}>
        <option value="auto">Detect from statement</option>
        {currencies.map(code => <option key={code}>{code}</option>)}
      </select>
    </label>
  </div>;
}

export function ImportDropzone({ busy, addFiles, populated, children }) {
  const [dragging, setDragging] = useState(false);
  return <div className="import-drop" data-active={dragging && !busy} data-populated={populated}
    onDragOver={event => {
      event.preventDefault();
      if (!busy) setDragging(true);
    }}
    onDragLeave={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false);
    }}
    onDrop={event => {
      event.preventDefault();
      setDragging(false);
      if (!busy) addFiles(event.dataTransfer.files);
    }}>
    <label className="import-upload" data-active={dragging && !busy} aria-disabled={busy}>
      <Upload size={48} strokeWidth={1.55} aria-hidden />
      <span>{dragging ? 'Release to add files' : populated ? 'Drop or add more files' : 'Drop files or click to upload'}</span>
      {!populated && <small>CSV, TSV, XLS or XLSX</small>}
      <input aria-label="Statement files" type="file" accept=".csv,.xlsx,.xls,.tsv" multiple disabled={busy}
        onChange={event => { addFiles(event.target.files); event.target.value = ''; }} />
    </label>
    {children}
  </div>;
}

export function ImportFile({ currencies, upload, people, busy, reading, update, remove, showSettings }) {
  const { file, personId, currency, source, account } = upload;
  const [editing, setEditing] = useState(showSettings || !personId);
  const drawerId = useId();
  const owner = people.find(person => person.id === personId);
  const summary = [owner?.name || 'Choose owner', account, types[source], currency !== 'auto' && currency].filter(Boolean);
  return <div className="import-file" data-expanded={editing}>
    <button type="button" className="import-file-toggle" disabled={busy} aria-expanded={editing}
      aria-controls={editing ? drawerId : undefined} aria-label={'Settings for ' + file.name}
      title={file.name + ' · ' + summary.join(' · ')} onClick={() => setEditing(!editing)}>
      <span className="import-file-icon" aria-hidden>
        <FileSpreadsheet size={48} strokeWidth={1.5} />
        {reading ? <LoaderCircle className="import-spin" size={15} /> : <Check size={14} strokeWidth={3} />}
      </span>
      <span className="import-filename"><span>{file.name}</span><ChevronDown size={16} aria-hidden /></span>
    </button>
    <button className="import-remove" type="button" disabled={busy} aria-label={'Remove ' + file.name} onClick={remove}>
      <X size={15} aria-hidden />
    </button>
    <Presence present={editing}><div className="import-drawer" data-open={editing}>
      <fieldset id={drawerId} disabled={busy || !editing} aria-label={'File settings for ' + file.name}>
        <ImportSettings currencies={currencies} people={people} owner={personId} source={source} currency={currency}
          account={account} filename={file.name} update={update} />
      </fieldset>
    </div></Presence>
  </div>;
}
