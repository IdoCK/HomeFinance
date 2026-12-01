import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FINANCIAL_CHANGE_EVENT } from '@/lib/financial-events';

/** Bridge existing imperative pages to the shared Home/planning query cache. */
export function FinancialCacheSync() {
  const client = useQueryClient();
  useEffect(() => {
    const refresh = () => {
      void Promise.allSettled([
        client.invalidateQueries({ queryKey: ['home'] }),
        client.invalidateQueries({ queryKey: ['trends'] }),
        client.invalidateQueries({ queryKey: ['category-history'] }),
        client.invalidateQueries({ queryKey: ['planning'] }),
      ]);
    };
    window.addEventListener(FINANCIAL_CHANGE_EVENT, refresh);
    return () => window.removeEventListener(FINANCIAL_CHANGE_EVENT, refresh);
  }, [client]);
  return null;
}
