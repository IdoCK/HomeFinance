import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import './Guide.css';

const SECTIONS: { id: string; title: string; content: ReactNode }[] = [
  { id: 'start', title: 'Start with the question you have', content: <>
    <p><Link to="/">Home</Link> brings one month together: income, spending, comparisons and category detail. Choose the month you want to understand, then choose a category to investigate. Empty or unavailable figures stay labeled rather than being filled with example amounts.</p>
    <p>Use <Link to="/analysis">Analysis</Link> for category comparisons, <Link to="/recurring">Recurring</Link> for upcoming bills, and <Link to="/transactions">Ledger</Link> for individual records.</p>
  </> },
  { id: 'switches', title: 'Household, people and currency', content: <>
    <p>Use the visible Household and member buttons to change the view. Household combines recorded activity; it does not split a shared amount into assumed percentages. Accounts, goals and budgets have their own ownership, so a household plan can differ from the sum of two personal plans.</p>
    <p>USD / ILS changes the display currency. Transactions retain their original amount and currency. Missing conversion data is a reason to review rates, not to treat an unknown amount as zero. Person choices organize your local ledger; they are not separate logins.</p>
  </> },
  { id: 'overview', title: 'Read the monthly dashboard', content: <>
    <p>Income, actual spending and income minus spending are transaction totals. The monthly spending plan adds category budgets and recurring bills outside those budgets. A remaining plan amount is not an account balance or a guarantee that the money is available.</p>
    <p>Choose the grid icon (<strong>Edit dashboard</strong>) to select up to four headline metrics, rearrange blocks or add a bar or line chart. Drag a block by its grip to reorder it directly on Home. Keyboard users can focus a grip and press the arrow keys. Each profile saves its layout separately. Restore defaults resets only the current view after you save.</p>
    <p>Use Edit categories on Spending mix to change the pie. Rent is hidden by default when identified by category or a rent merchant under Housing. Choose Show all to include it. These filters only affect this chart.</p>
    <p>Historical plans are shown only when a real plan record exists. Imported dates describe the activity available to the app; they do not prove every account is complete. Financial Security shows your dated account balances.</p>
    <p>Select a Spending mix slice to open the category over Home. Choose another slice or All categories to compare merchants. Open Spending over time for monthly history. Press Escape or close the card to return to Home. Refunds remain in actual spending. Negative category totals appear as signed amounts.</p>
    <p>Category trends compares six months through the selected month. Hover, tap or use the arrow keys to inspect a month. Use the sliders button on the chart to select categories or click a legend entry to remove it. Expand the chart to compare up to eight categories over six months, twelve months or all available history. Housing, rent and mortgage are selectable but normally hidden to make smaller changes easier to see.</p>
  </> },
  { id: 'transactions', title: 'Review and correct transactions', content: <>
    <p>Ledger opens with the newest activity first. Filter by status, file or currency above the table. On desktop, expand the status to edit a classification. On a phone, tap a row for details.</p>
    <p>Classification distinguishes recurring, discretionary, planned/one-time, irregular essential, transfer and card payment. Pending rows, transfers and card payments can be excluded from analytical spending even when the original inclusion flag remains checked. Review the row's counting explanation.</p>
    <p>Transfers have evidence-based pair suggestions. A bank debit paying a credit-card bill must not count again alongside itemized card purchases. Review it and classify the payment deliberately; the app does not silently exclude every generic direct debit. Automatic amount-based card-statement/bank-bill reconciliation is not yet available.</p>
  </> },
  { id: 'analysis', title: 'Explore, compare and investigate', content: <>
    <p><Link to="/analysis">Analysis</Link> keeps date ranges, weekdays/weekends, individual days, events, non-contiguous months and categories. Filters work together. Explore category trends and parent groups, then drill from category to vendor to rows.</p>
    <p>Compare includes weekdays versus weekends and this month versus last, with total or per-calendar-day values. The People view is available for Household and compares category spending between the two members. Vendor groups combine spelling variations; their rules remain editable.</p>
    <p>On Home, use the history chart to switch between income and spending, net cash flow and savings rate. Income is green and spending is red. Category changes compares matching days while a month is in progress.</p>
  </> },
  { id: 'budgets', title: 'Monthly plans and weekly allowances', content: <>
    <p><Link to="/budgets">Category budgets</Link> shows the current month. Select Edit and save your changes. You can undo the last change or removal while you remain in that view. Daily projections apply to flexible spending. Housing and categories containing detected fixed bills show actual spending only. Personal and household budgets are separate.</p>
    <p><Link to="/plan">Plan</Link> combines actual activity, monthly planning and upcoming purchases. Choose which flexible categories should have weekly allowances. Calendar weeks are clipped to the month; the share of the monthly budget depends on the overlapping days. Uneven spending in one week does not by itself mean the month's plan has failed.</p>
  </> },
  { id: 'recurring', title: 'Recurring charges and upcoming bills', content: <>
    <p><Link to="/recurring">Recurring</Link> detects merchant patterns and shows cadence, typical costs, estimated next dates and monthly/annual commitments. Price changes, new charges and possible cancellations are observations to review.</p>
    <p>These are estimates from transactions, not confirmed scheduled payments. The app cannot pay a bill or cancel a subscription. Choose the person or Everyone for a shared merchant. Mark a merchant Not recurring to correct a false match or Ended when a bill stops. Restore it under Reviewed merchants. Your past purchases stay in spending.</p>
  </> },
  { id: 'goals', title: 'Goals and planned purchases', content: <>
    <p><Link to="/goals">Goals</Link> retains savings targets, dates, short/long horizons, notes, saved-amount edits, household progress and estimated contribution needs/completion. Longer-term calculations use assumptions; they are not guaranteed returns.</p>
    <p>Planned purchases in Plan are a separate reservation workflow. Edit, complete, cancel or match a purchase to a qualifying recorded transaction. Completing or cancelling releases its future reservation; matching must not add the same purchase to spending a second time.</p>
  </> },
  { id: 'networth', title: 'Balances, account history and reconciliation', content: <>
    <p><Link to="/networth">Net worth</Link> shows a snapshot for each month. Choose an account to see its balance history. Use <strong>Update balance</strong> for today, or <strong>Add past balance</strong> to enter a previous date. You can also update several balances together in their account currencies. Click a current amount to confirm it or leave an input blank to skip it. Older dates never replace newer values.</p>
    <p>Statement imports record reliable running balances for matched accounts. Choose the balance account during review if needed. For previously imported files, choose <strong>Add past balance</strong>, then <strong>Add month-end balances from statements</strong>.</p>
    <p>Select a person and open <strong>Checklist</strong> beside the menu. Personal accounts appear automatically. Use + to add a recurring item or restore an account. Checks reset each month. Review earlier months with the arrows. Removing an account from the checklist keeps its financial history.</p>
    <p>A balance counts in its recorded month. A statement counts in the month of its last posted transaction. If a match is unclear, choose a checklist item under Statements before saving. Use the arrow beside a filename to override the owner, account label, statement type or fallback currency.</p>
    <p>An outdated amount carries forward until updated. Missing balances need a first entry.</p>
    <p>Statement reconciliation compares a statement's opening balance, signed movements and ending balance. This differs from matching a bank payment to a separate card statement. Review source currency before populating an account from a file.</p>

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
    <ol><li>Select a personal profile, open <strong>Import</strong> in the tab bar, choose or drop CSV/TSV/Excel files, and open file settings only if you need to override the owner, account, type or currency.</li><li>Review all files together. Each transaction keeps its currency from the statement. Choose a currency if the file does not identify one.</li><li>Type a category and press Enter or Tab to accept the first match. Press Escape to keep what you typed.</li><li>Check warnings, possible overlaps and pending activity. The ledger saves every new transaction. <strong>Count in totals</strong> controls whether each row affects the totals.</li><li>Check balance accounts under Statements, then import the reviewed rows. Previously imported files are skipped.</li></ol>
    <p>Known formats use the registry. Unknown formats can use the optional local Ollama parser; its readiness is shown. Inference still needs review. Interactive teaching of a new registry format and automatic merchant-keyword learning from the old Streamlit workflow are not claimed by this importer.</p>
    <p>Rows that predate source-file tracking need manual review before re-importing the same statements. A new import does not automatically merge those older untracked rows.</p>
  </> },
  { id: 'sources', title: 'Sources and Pull latest', content: <>
    <p><Link to="/sources">Sources</Link> keeps manual files and balances alongside optional connections and an import folder. Pull latest reports each source separately. A failed source retains its previous information; downloaded transactions enter review rather than silently rewriting the ledger.</p>
    <p>Bank and investment integrations require their own setup and verified account coverage. An available adapter does not mean an institution is connected. Cached provider data may differ from a newly fetched bank export.</p>
  </> },
  { id: 'studio', title: 'Your saved charts', content: <>
    <p><Link to="/studio">Chart Studio</Link> retains six metrics and compatible line, area, bar and donut views, time windows, a live preview and an ordered My Charts board. Pinning saves to the Studio board, not to Home.</p>
    <p>Chart specifications, column settings and appearance preferences are stored in this browser. Keep the same browser/origin when updating the local app if you want those browser preferences to remain visible.</p>
  </> },
  { id: 'insights', title: 'Observations and optional AI', content: <>
    <p>The optional next action uses recorded evidence and may be empty. Dismiss or snooze an observation when appropriate. No action is required merely because the app is open.</p>
    <p><Link to="/insights">AI Insights</Link> remains a separate optional tool. Review the summary and confirm you agree to send it to Claude before generating insights. The app uses the installed Claude CLI; a direct API-key field or multi-provider switch is not part of this interface. User-entered category/goal names can be identifying even when raw transaction descriptions and goal notes are omitted.</p>
  </> },
  { id: 'settings', title: 'Settings and appearance', content: <>
    <p><Link to="/settings">Settings</Link> keeps people names, shared category/vendor rules, parent groups, display currency and editable exchange rates. Rule changes are shared across both members. Existing transaction rows are not silently repaired or reclassified as part of a visual update.</p>
    <p>Use Tab style in the top menu to change how navigation looks. Light is the default. Appearance lets you switch to dark mode. The current interface is English; Hebrew statement support is an import feature, not a fully translated interface. Check-in settings control weekly/monthly preference, optional observations and refresh on opening. They do not schedule external email/push messages.</p>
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
