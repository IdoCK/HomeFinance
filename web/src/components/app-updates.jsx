import { toast } from 'sonner';
import { useEffect, useState } from 'react';
import { Surface } from '@/components/calm';

const download = 'https://github.com/IdoCK/HomeFinance/releases/latest/download/HomeFinance.exe';

export function AppUpdates() {
  const [info, setInfo] = useState(null);
  const [result, setResult] = useState({});
  const [busy, setBusy] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/version', { signal: controller.signal, cache: 'no-store' })
      .then(response => response.json())
      .then(data => { setInfo(data); setResult({ pending: data.pending }); })
      .catch(() => { if (!controller.signal.aborted) setResult({ error: 'Version unavailable.' }); });
    return () => controller.abort();
  }, []);

  async function update() {
    const action = result.available ? 'install?release=' + result.available : 'check';
    setBusy(result.available ? 'Downloading and verifying…' : 'Checking…');
    try {
      const response = await fetch('/api/updates/' + action, {
        method: 'POST', headers: { 'X-HomeFinance-Update': '1' },
      });
      const data = await response.json();
      if (!response.ok) toast.error('Update failed');
      else if (data.pending) toast.success('Update installed. Reopen HomeFinance to finish.');
      else toast.info(data.available ? 'Update available' : 'HomeFinance is up to date');
      setResult(response.ok ? data : { error: data.detail });
    } catch {
      toast.error("Could not reach HomeFinance");
      setResult({ error: 'Could not reach HomeFinance. Reopen the app and try again.' });
    } finally {
      setBusy('');
    }
  }

  return <Surface title="HomeFinance updates">
    <div className="calm-actions">
      <span>{info?.label}</span>
      {info?.release > 0 && !result.pending &&
        <button type="button" className="calm-button" disabled={!!busy} onClick={update}>
          {busy || (result.available ? 'Install build ' + result.available : 'Check for updates')}
        </button>}
      {info?.release === 0 && <a href={download}>Get the Windows app</a>}
    </div>
    <p role="status" className="calm-note">
      {result.error || (result.pending ? 'Build ' + result.pending + ' installed. Close the HomeFinance terminal and reopen the same EXE.'
        : result.available === null ? 'You’re up to date.'
        : result.available ? 'The update replaces this EXE and keeps your data folder in place.'
        : info?.release ? 'Checks GitHub only when you ask. No financial data is sent.'
        : info ? 'This copy runs from your local files. The Windows release includes in-app updates.' : '')}
    </p>
  </Surface>;
}
