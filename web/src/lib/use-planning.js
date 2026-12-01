import { holdingPersonaLayout } from "@/components/period-motion";
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { usePersona } from '@/lib/persona';
import { useCurrency } from '@/lib/currency';
import { getPlanning } from '@/lib/planning-api';

export function usePlanning() {
  const { personId } = usePersona();
  const { currency } = useCurrency();
  return useQuery({ queryKey: ['planning', personId ?? 'household', currency], queryFn: () => getPlanning(personId, currency), placeholderData: previous => holdingPersonaLayout() ? previous : undefined, staleTime: 30_000 });
}
export function usePlanningMutation(fn) {
  const client = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => client.invalidateQueries({ queryKey: ['planning'] }) });
}
