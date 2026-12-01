import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import Transactions from '@/pages/Transactions';

export default function TransactionsCalm() {
  const client = useQueryClient();
  const refresh = useCallback(() => {
    for (const key of ['planning', 'transactions', 'classifications', 'home']) {
      client.invalidateQueries({ queryKey: [key] });
    }
  }, [client]);
  return <div className="calm-page"><Transactions onChanged={refresh} /></div>;
}
