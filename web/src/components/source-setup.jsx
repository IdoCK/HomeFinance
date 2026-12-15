import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { usePersona } from '@/lib/persona';
import { apiGet, getNetWorth } from '@/lib/api';
import { addSource, editSource } from '@/lib/planning-api';
import { Surface, MutationMessage, QueryState } from '@/components/calm';

const secret = (name) => /secret|token|password|credentials/i.test(name);
const labels = { folder: 'Folder path on this computer', person_id: 'Statement owner', account_key: 'Account name for imports', currency: 'Statement currency', client_id: 'Plaid client ID', secret: 'Plaid secret', access_token: 'Authorized access token', token: 'Flex token', query_id: 'Flex query ID', account_id: 'Account for balances', company: 'Institution helper ID', credentials: 'Helper sign-in details (JSON)', product: 'Plaid product' };
export function SourceSetup({ providers, source, onDone, initialProvider = 'folder' }) {
  const client = useQueryClient();
  const { people } = usePersona();
  const [provider, setProvider] = useState(source?.provider || initialProvider);
  const [error, setError] = useState('');
  const selected = providers.find((item) => item.id === provider) ?? providers[0];
  const accounts = useQuery({ queryKey: ['networth', 'source-options'], queryFn: () => getNetWorth({}), enabled: Boolean(selected?.fields.includes('account_id')), staleTime: 30_000 });
  const save = useMutation({ mutationFn: (body) => source ? editSource(source.id, body) : addSource(body), onSuccess: () => { client.invalidateQueries({ queryKey: ['sources'] }); onDone(); } });
  const submit = (event) => {
    event.preventDefault();
    setError('');
    const form = new FormData(event.currentTarget);
    const config = {};
    try {
      selected.fields.forEach((field) => {
        const value = String(form.get(field) || '').trim();
        if (secret(field) && !value) return;
        if (!value) return;
        config[field] = field === 'credentials' ? JSON.parse(value) : /^(person_id|account_id)$/.test(field) ? Number(value) : value;
      });
      if (config.credentials && (typeof config.credentials !== 'object' || Array.isArray(config.credentials))) throw new Error('Invalid credentials object');
      save.mutate({ name: String(form.get('name')).trim(), provider: selected.id, config, enabled: source?.enabled ?? true });
    } catch { setError('Sign-in details must be a valid JSON object. Check the helper’s required fields.'); }
  };
  return <Surface title={source ? `Edit ${source.name}` : 'Add a source'}><form className="calm-form-grid" onSubmit={submit}><label>Name<input name="name" maxLength={100} required defaultValue={source?.name || ''} placeholder="e.g. Household statements" /></label><label>Source type<select value={selected?.id} disabled={Boolean(source)} onChange={(e) => setProvider(e.target.value)}>{providers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>{selected?.fields.map((field) => <label key={`${selected.id}-${field}`}>{labels[field] || field.replaceAll('_', ' ')}{field === 'person_id' ? <select name={field} defaultValue={source?.config[field] || ''}><option value="">Choose during review</option>{people.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</select> : field === 'account_id' ? <select name={field} defaultValue={source?.config[field] || ''}><option value="">Choose account</option>{accounts.data?.accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currency}</option>)}</select> : field === 'currency' ? <select name={field} defaultValue={source?.config[field] || 'auto'}><option value="auto">Detect from statement</option>{['USD', 'ILS', 'EUR', 'GBP'].map((currency) => <option key={currency}>{currency}</option>)}</select> : <input name={field} autoComplete={secret(field) ? 'new-password' : 'off'} defaultValue={secret(field) ? '' : source?.config[field] || ''} type={secret(field) ? 'password' : 'text'} placeholder={source?.has_credentials && secret(field) ? 'Stored · leave blank to keep' : undefined} />}</label>)}<p className="calm-note calm-full-row">{selected?.description} {selected && !selected.configured && 'Setup is required before this provider can pull data.'}</p>{selected?.id === 'folder' && <p className="calm-note calm-full-row">Example folder: C:\Statements. New files are staged for your review. They are never moved or removed.</p>}<button className="calm-button" disabled={!selected || save.isPending}>{save.isPending ? 'Saving…' : source ? 'Save source settings' : 'Add source'}</button><button className="calm-button secondary" type="button" onClick={onDone}>Cancel</button>{error && <p className="calm-error calm-full-row" role="alert">{error}</p>}</form><MutationMessage mutation={save} />{selected?.id === 'ibkr' && accounts.isError && <p role="alert" className="calm-error">Account choices could not load. Open manual balances and try again.</p>}</Surface>;
}
export function SourceAccountMapping({ source }) {
  const [mappingError, setMappingError] = useState(false);
  const [requested, setRequested] = useState(false);
  const client = useQueryClient();
  const provider = useQuery({ queryKey: ['provider-accounts', source.id], queryFn: () => apiGet(`/sources/${source.id}/provider-accounts`), enabled: requested, staleTime: 30_000 });
  const local = useQuery({ queryKey: ['networth', 'source-options'], queryFn: () => getNetWorth({}), enabled: requested, staleTime: 30_000 });
  const save = useMutation({ mutationFn: (body) => editSource(source.id, body), onSuccess: () => client.invalidateQueries({ queryKey: ['sources'] }) });
  if (!requested) return <button className="calm-button secondary" onClick={() => setRequested(true)}>Map connected account balances</button>;
  return <div className="calm-mapping"><QueryState query={provider}><QueryState query={local}>{provider.data && local.data && <form onChange={() => setMappingError(false)} onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const account_map = Object.fromEntries(Array.from(form.entries()).filter(([, value]) => value).map(([key, value]) => [key, Number(value)])); const destinations = Object.values(account_map);
    if (new Set(destinations).size !== destinations.length) {
      setMappingError(true);
      return;
    }
    setMappingError(false);
    save.mutate({ config: { account_map } }); }}><p className="calm-note">Choose which local account receives each connected balance. Transactions stay in statement review.</p>{provider.data.accounts.map((account) => <label className="calm-search-label" key={account.external_id}>{account.name} {account.mask ? `· ${account.mask}` : ''}<select name={account.external_id} defaultValue={source.config.account_map?.[account.external_id] || ''}><option value="">Keep unmapped</option>{local.data.accounts.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.currency}</option>)}</select></label>)}{mappingError && <p className="calm-error" role="alert">Choose a different local account for each connected balance or leave one unmapped.</p>}{!provider.data.accounts.length ? <p>No connected accounts were returned. Finish connection setup first.</p> : <button className="calm-button" disabled={save.isPending}>Save balance mapping</button>}<MutationMessage mutation={save} /></form>}</QueryState></QueryState></div>;
}
