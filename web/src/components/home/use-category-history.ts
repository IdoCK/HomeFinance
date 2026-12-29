import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import type { MonthlyHomeData } from '@/lib/home-api';
import type { CategoryHistory } from './category-average';

export function useCategoryHistory(data: MonthlyHomeData, enabled = true) {
  return useQuery({
    queryKey: ['home', 'category-history', data.person_id, data.display_currency, data.as_of],
    enabled,
    queryFn: () => apiGet<CategoryHistory>('/home/category-history', {
      person_id: data.person_id ?? undefined, display: data.display_currency,
    }),
    staleTime: 60_000,
  });
}
