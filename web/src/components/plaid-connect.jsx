import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiSend } from '@/lib/api';

export function PlaidConnect({ source }) {
  const [scriptRequested, setScriptRequested] = useState(false);
  const [sdkReady, setSdkReady] = useState(Boolean(window.Plaid));
  const [sdkError, setSdkError] = useState(false);
  const [linkError, setLinkError] = useState('');
  const client = useQueryClient();
  const token = useMutation({ mutationFn: () => apiSend('POST', `/sources/${source.id}/link-token`) });
  const exchange = useMutation({ mutationFn: (publicToken) => apiSend('POST', `/sources/${source.id}/exchange-token`, { public_token: publicToken }), onSuccess: () => client.invalidateQueries({ queryKey: ['sources'] }) });
  const exchangeToken = exchange.mutate;
  const linkToken = token.data?.link_token;
  useEffect(() => {
    if (!sdkReady || !linkToken || !window.Plaid) return;
    const handler = window.Plaid.create({ token: linkToken, onSuccess: (publicToken) => exchangeToken(publicToken), onExit: (error) => { if (error) setLinkError('The connection did not finish. Check your provider setup and try again.'); } });
    handler.open();
    return () => handler.destroy();
  }, [sdkReady, linkToken, exchangeToken]);
  return <div>{scriptRequested && !sdkReady && !sdkError && <script async src="https://cdn.plaid.com/link/v2/stable/link-initialize.js" onLoad={() => setSdkReady(true)} onError={() => setSdkError(true)} />}<button className="calm-button secondary" disabled={token.isPending || exchange.isPending} onClick={() => { setLinkError(''); setSdkError(false); setScriptRequested(true); token.mutate(); }}>{token.isPending ? 'Preparing connection…' : exchange.isPending ? 'Finishing connection…' : 'Connect bank with Plaid'}</button>{(token.isError || exchange.isError || sdkError || linkError) && <p className="calm-error" role="alert">{linkError || 'Could not connect. Check source settings and network availability, then try again.'}</p>}{exchange.isSuccess && <p role="status" className="calm-note">Connected. Map balances, then pull latest to stage statement activity for review.</p>}</div>;
}
