import { AppUpdates } from '@/components/app-updates';
import Settings from '@/pages/Settings';
import { ReviewPreferences } from '@/components/review-preferences';
import { Appearance } from '@/components/appearance';
export default function SettingsCalm() {
  return <Settings beforeSections={<><AppUpdates /><Appearance /><ReviewPreferences /></>} />;
}
