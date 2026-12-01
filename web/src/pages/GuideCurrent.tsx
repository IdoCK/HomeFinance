import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import './Guide.css';

const SECTIONS: { id: string; title: string; content: ReactNode }[] = [
  { id: 'start', title: 'Start with the question you have', content: <>
    <p><Link to="/">Home</Link> brings one month together: income, spending, comparisons and category detail. Choose the month you want to understand, then choose a category to investigate. Empty or unavailable figures stay labeled rather than being filled with example amounts.</p>
    <p>All your tools remain in the navigation. Use <Link to="/analysis">Analysis</Link> for deeper comparisons, <Link to="/trends">Trends</Link> for cash flow, savings rates and estimated recurring bills, and <Link to="/transactions">Transactions</Link> for individual records.</p>
  </> },
  { id: 'switches', title: 'Household, people and currency', content: <>
    <p>Use the visible Household and member buttons to change the view. Household combines recorded activity; it does not split a shared amount into assumed percentages. Accounts, goals and budgets have their own ownership, so a household plan can differ from the sum of two personal plans.</p>
    <p>USD / ILS changes the display currency. Transactions retain their original amount and currency. Missing conversion data is a reason to review rates, not to treat an unknown amount as zero. Person choices organize your local ledger; they are not separate logins.</p>
  </> },
  { id: 'overview', title: 'Read the monthly dashboard', content: <>
    <p>Income, actual spending and income minus spending are transaction totals. The monthly spending plan adds category budgets and recurring bills outside those budgets. A remaining plan amount is not an account balance or a guarantee that the money is available.</p>
    <p>Income uses green, outflows use red and planning uses honey accents. Signed amounts, labels and exact values carry the meaning alongside color. A red expense is an outflow, not a judgment about the purchase.</p>
    <p>Historical plans are shown only when a real plan record exists. Imported dates describe the activity available to the app; they do not prove every account is complete. Financial Security shows your dated account balances.</p>
    <p>Select a category to see its monthly history and merchants ranked by spending. Refunds remain in actual spending; a negative category total needs a signed view rather than an inaccurate donut. Hover over a chart to see exact values.</p>
  </> },
  { id: 'transactions', title: 'Review and correct transactions', content: <>
    <p>The ledger supports search and category, inclusion, source-file and original-currency filters. Edit category and inclusion in the row. Sort, resize and reorder columns; saved widths/order stay in this browser. Household view includes the recorded person.</p>
    <p>Classification distinguishes recurring, discretionary, planned/one-time, irregular essential, transfer and card payment. Pending rows, transfers and card payments can be excluded from analytical spending even when the original inclusion flag remains checked. Review the row's counting explanation.</p>
    <p>Transfers have evidence-based pair suggestions. A bank debit paying a credit-card bill must not count again alongside itemized card purchases. Review it and classify the payment deliberately; the app does not silently exclude every generic direct debit. Automatic amount-based card-statement/bank-bill reconciliation is not yet available.</p>
  </> },
  { id: 'analysis', title: 'Explore, compare and investigate', content: <>
    <p><Link to="/analysis">Analysis</Link> keeps date ranges, weekdays/weekends, individual days, events, non-contiguous months and categories. Filters work together. Explore category trends and parent groups, then drill from category to vendor to rows.</p>
    <p>Compare includes weekdays versus weekends and this month versus last, with total or per-calendar-day values. The People view is available for Household and compares category spending between the two members. Vendor groups combine spelling variations; their rules remain editable.</p>
    <p><Link to="/trends">Trends</Link> preserves the earlier detailed overview, including savings-rate trajectory and household spending breakdowns. Its income-based safe-to-spend calculation is distinct from the cash-aware planning estimate.</p>
  </> },
  { id: 'budgets', title: 'Monthly plans and weekly allowances', content: <>
    <p><Link to="/budgets">Category budgets</Link> keeps monthly caps, parent-category coverage, expected-to-date pacing and projections. Personal and household budget sets are separate. A projected total is an estimate based on recorded activity.</p>
    <p><Link to="/plan">Plan</Link> combines actual activity, monthly planning and upcoming purchases. Choose which flexible categories should have weekly allowances. Calendar weeks are clipped to the month; the share of the monthly budget depends on the overlapping days. Uneven spending in one week does not by itself mean the month's plan has failed.</p>
  </> },
  { id: 'recurring', title: 'Recurring charges and upcoming bills', content: <>
    <p><Link to="/recurring">Recurring</Link> detects merchant patterns and shows cadence, typical costs, estimated next dates and monthly/annual commitments. Price changes, new charges and possible cancellations are observations to review.</p>
    <p>These are estimates from transactions, not confirmed scheduled payments. The app cannot pay a bill or cancel a subscription. Mark a merchant Not recurring to correct a false match or Ended when a bill stops. Restore it under Reviewed merchants. Your past purchases stay in spending.</p>
  </> },
  { id: 'goals', title: 'Goals and planned purchases', content: <>
    <p><Link to="/goals">Goals</Link> retains savings targets, dates, short/long horizons, notes, saved-amount edits, household progress and estimated contribution needs/completion. Longer-term calculations use assumptions; they are not guaranteed returns.</p>
    <p>Planned purchases in Plan are a separate reservation workflow. Edit, complete, cancel or match a purchase to a qualifying recorded transaction. Completing or cancelling releases its future reservation; matching must not add the same purchase to spending a second time.</p>
  </> },
  { id: 'networth', title: 'Balances, account history and reconciliation', content: <>
    <p><Link to="/networth">Net worth</Link> keeps assets and liabilities, shared/personal ownership, current balances, dated manual snapshots, per-account history and statement-based history population. You can keep updating savings and investment balances manually.</p>
    <p>Statement reconciliation compares a statement's opening balance, signed movements and ending balance. This differs from matching a bank payment to a separate card statement. Review source currency before populating an account from a file.</p>
    <p>Wealth growth, CAGR, FIRE metrics, milestones and contribution/compounding projections remain available as advanced estimates. The assumed annual return is editable in Settings. The UI uses the projection's default horizon.</p>
  </> },
  { id: 'security', title: 'Financial Security', content: <>
    <p><Link to="/security">Financial Security</Link> distinguishes accessible cash, protected reserves, emergency targets and planned obligations. Investments and HSA accounts are not everyday spendable cash unless you explicitly mark them accessible.</p>
    <p>Forecasts and income scenarios use entered assumptions and recorded balances. Review the balance dates, missing-rate/coverage messages and assumptions before using an estimate. A refresh time is not the same as an account-balance date or reconciliation status.</p>
  </> },
  { id: 'events', title: 'Events and shared context', content: <>
    <p><Link to="/events">Events</Link> groups activity through manual tags, date windows and recurring rules. Use events as a filter in Analysis for a trip, a repeating schedule or another useful context.</p>
    <p>A signed net amount and a spending total answer different questions. Pending, excluded and payment classifications need to be respected when comparing event figures with the rest of the app.</p>
  </> },
  { id: 'import', title: 'Import several statements together', content: <>
    <ol><li>Open <Link to="/import">Import statements</Link>, choose or drop CSV/TSV/Excel files, and check each file's owner, account, type and currency.</li><li>Read all files into one review. Keep date, amount sign, currency, category and source context together. Bulk currency changes apply only to the scope shown by the control.</li><li>Review interpretation warnings, possible overlaps and pending rows. Row selection controls what is imported; spending inclusion is a separate choice.</li><li>Save the reviewed rows together. Known file/provider identities prevent repeated imports; similar purchases are not silently discarded as duplicates.</li></ol>
    <p>Known formats use the registry. Unknown formats can use the optional local Ollama parser; its readiness is shown. Inference still needs review. Interactive teaching of a new registry format and automatic merchant-keyword learning from the old Streamlit workflow are not claimed by this importer.</p>
    <p>Rows that predate source-file tracking need manual review before re-importing the same statements. A new import does not automatically merge those older untracked rows.</p>
  </> },
  { id: 'sources', title: 'Sources and Pull latest', content: <>
    <p><Link to="/sources">Sources</Link> keeps manual files and balances alongside optional connections and an import folder. Pull latest reports each source separately. A failed source retains its previous information; downloaded transactions enter review rather than silently rewriting the ledger.</p>
    <p>Bank and investment integrations require their own setup and verified account coverage. An available adapter does not mean an institution is connected. Cached provider data may differ from a newly fetched bank export.</p>
  </> },
  { id: 'studio', title: 'Your saved charts', content: <>
    <p><Link to="/studio">Studio</Link> retains six metrics and compatible line, area, bar and donut views, time windows, a live preview and an ordered My Charts board. Pinning saves to the Studio board, not to Home.</p>
    <p>Chart specifications, column settings and appearance preferences are stored in this browser. Keep the same browser/origin when updating the local app if you want those browser preferences to remain visible.</p>
  </> },
  { id: 'insights', title: 'Observations and optional AI', content: <>
    <p>The optional next action uses recorded evidence and may be empty. Dismiss or snooze an observation when appropriate. No action is required merely because the app is open.</p>
    <p><Link to="/insights">AI Insights</Link> remains a separate optional tool. Preview its aggregate payload before generating. The app uses the installed Claude CLI; a direct API-key field or multi-provider switch is not part of this interface. User-entered category/goal names can be identifying even when raw transaction descriptions and goal notes are omitted.</p>
  </> },
  { id: 'settings', title: 'Settings and appearance', content: <>
    <p><Link to="/settings">Settings</Link> keeps people names, shared category/vendor rules, parent groups, display currency and editable exchange rates. Rule changes are shared across both members. Existing transaction rows are not silently repaired or reclassified as part of a visual update.</p>
    <p>Appearance groups the light/dark theme and Language information. The current interface is English; Hebrew statement support is an import feature, not a fully translated interface. Check-in settings control weekly/monthly preference, optional observations, simplified Home and refresh on opening. They do not schedule external email/push messages.</p>
  </> },
  { id: 'data', title: 'Your local data', content: <>
    <p>The ledger and account records stay in the local app's data directory. Back up that directory before moving or updating the app. The visual update does not insert example finances or automatically rewrite historic totals.</p>
    <p>Recorded balances, transaction totals and forecasts remain separate. If information is missing, check the relevant source, rate or review state rather than assuming the household has no money or no spending.</p>
  </> },
];

export default function GuideCurrent() {
  const [active, setActive] = useState('start');
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.filter((entry) => entry.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible[0]) setActive(visible[0].target.id);
    }, { rootMargin: '-10% 0px -65% 0px' });
    SECTIONS.forEach(({ id }) => { const element = document.getElementById(id); if (element) observer.observe(element); });
    return () => observer.disconnect();
  }, []);
  return <div className="finance-guide">
    <header><h1>Your HomeFinance guide</h1><p>A month in view, a clear path to the details.</p></header>
    <div className="finance-guide-layout">
      <nav aria-label="Guide contents">{SECTIONS.map(({ id, title }) => <a key={id} href={`#${id}`} aria-current={active === id ? 'location' : undefined} onClick={() => setActive(id)}>{title}</a>)}</nav>
      <div>{SECTIONS.map(({ id, title, content }) => <section id={id} key={id}><h2>{title}</h2>{content}</section>)}</div>
    </div>
  </div>;
}
