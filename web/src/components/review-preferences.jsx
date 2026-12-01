import { usePlanningMutation } from '@/lib/use-planning';
import { useQuery } from '@tanstack/react-query';
import { apiGet } from '@/lib/api';
import { savePlanningSettings } from '@/lib/planning-api';
import { Surface, QueryState, MutationMessage } from '@/components/calm';

export function ReviewPreferences() {
  const query = useQuery({ queryKey: ['planning', 'settings'], queryFn: () => apiGet('/planning/settings'), staleTime: 30_000 });
  const save = usePlanningMutation(savePlanningSettings);
  return <Surface title="Make your check-in feel like you"><QueryState query={query}>{query.data && <form key={query.dataUpdatedAt} className="calm-preferences" onSubmit={(event) => { event.preventDefault(); const form = new FormData(event.currentTarget); save.mutate({ review_frequency: form.get('review_frequency'), notifications: form.has('notifications'), calm_home: form.has('calm_home'), refresh_on_open: form.has('refresh_on_open') }); }}><label>Check-in rhythm<select name="review_frequency" defaultValue={query.data.review_frequency}><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></label><p className="calm-note">Your preferred review cadence. This local app does not send scheduled email or push messages.</p><label className="calm-check"><input type="checkbox" name="notifications" defaultChecked={query.data.notifications} />Show optional spending observations</label><label className="calm-check"><input type="checkbox" name="calm_home" defaultChecked={query.data.calm_home} />Simplified Home with fewer details</label><label className="calm-check"><input type="checkbox" name="refresh_on_open" defaultChecked={query.data.refresh_on_open} />Check sources when Home opens</label><p className="calm-note">Source checks happen in the background. Saved information stays available while they run.</p><button className="calm-button" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save preferences'}</button><MutationMessage mutation={save} /></form>}</QueryState></Surface>;
}
