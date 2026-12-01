import { useTheme } from '@/lib/theme';

export function Appearance() {
  const { theme, toggle } = useTheme();
  return <section className="calm-surface finance-appearance" aria-labelledby="appearance-heading">
    <h2 id="appearance-heading">Appearance</h2>
    <fieldset>
      <legend>Color theme</legend>
      <div className="finance-choice-row">{['light', 'dark'].map((choice) => <button key={choice} type="button" aria-pressed={theme === choice} onClick={() => { if (theme !== choice) toggle(); }}>{choice === 'light' ? 'Light' : 'Dark'}</button>)}</div>
    </fieldset>
    <div className="finance-language">
      <div><span>Language</span><strong>English</strong></div>
      <p>The interface currently uses English. Hebrew statements are supported during import.</p>
    </div>
  </section>;
}
