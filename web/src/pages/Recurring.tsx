import { PersonaName, holdingPersonaLayout } from "@/components/period-motion";
import { CircleStop, LoaderCircle, Repeat2, RotateCcw } from "lucide-react";
import { Count, allowsMotion } from "@/components/period-motion";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { saveRecurringReview, type ReviewStatus, getRecurring, type RecurringAnomaly, type RecurringCharge, type RecurringData } from "@/lib/api";
import { usePersona } from "@/lib/persona";
import { useCurrency } from "@/lib/currency";
import { formatMoney } from "@/components/money";
import { Loading } from "@/components/loading";
import { FinancialUnavailable } from "@/components/financial-unavailable";

const ANOMALY: Record<RecurringAnomaly["type"], { label: string; color: string }> = {
  price_change: { label: "price change", color: "#F59E0B" },
  possibly_canceled: { label: "maybe canceled", color: "var(--fl-muted)" },
  new: { label: "new", color: "var(--persona-solid)" },
};

const badge: CSSProperties = {
  border: "1px solid var(--fl-line)", borderRadius: 999, padding: "2px 10px",
  fontSize: 11, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--fl-muted)",
};

type ReviewAction = { vendor: string; owner?: number; status: ReviewStatus; exiting: boolean };

function ChargeRow({ c, disabled, action, onReview, personId }: {
  personId?: number;
  c: RecurringCharge;
  disabled: boolean;
  action?: ReviewAction;
  onReview: (status: ReviewStatus, owner?: number) => void;
}) {
  const [choice, setChoice] = useState("");
  const owners = c.owners ?? [];
  const shared = personId == null && owners.length > 1;
  const owner = personId ?? (shared ? owners.find(p => String(p.id) === choice)?.id : owners[0]?.id);
  const unavailable = disabled || (shared && owner == null && choice !== "everyone");
  return (
    <section className="frosted-card recurring-row" aria-label={c.vendor} data-exiting={action?.exiting || undefined} aria-busy={Boolean(action)}>
      <div style={{ display: "grid", gap: 6 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <span style={{ fontWeight: 700 }}>{c.vendor}</span>
          {personId == null && !shared && <small>{owners[0]?.name ?? "Everyone"}</small>}
          <span style={badge}>{c.cadence}</span>
          <span style={{ ...badge, color: c.kind === "fixed" ? "var(--fl-muted)" : "#F59E0B" }}>{c.kind}</span>
          {c.category && <span style={{ color: "var(--fl-muted)", fontSize: 13 }}>{c.category}</span>}
        </div>
        <div style={{ fontSize: 12, color: "var(--fl-muted)" }}>Expected {c.next_expected} · {c.count} charges</div>
        {shared && (
          <select aria-label={`Review ${c.vendor} for`} value={choice} disabled={disabled}
            onChange={event => setChoice(event.target.value)}
            style={{ width: "fit-content", maxWidth: "100%", padding: "5px 8px", fontSize: 13,
              color: "var(--fl-ink)", background: "transparent", border: "1px solid var(--fl-line)", borderRadius: 6 }}>
            <option value="" disabled>Choose person</option>
            {owners.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="everyone">Everyone</option>
          </select>
        )}
      </div>
      <div style={{ textAlign: "right" }}>
        <div style={{ fontSize: 20, fontWeight: 800, fontVariantNumeric: "tabular-nums" }}>
          <Count value={c.monthly_cost} format={formatMoney} /><span style={{ fontSize: 12, fontWeight: 500, color: "var(--fl-muted)" }}>/mo</span>
        </div>
      </div>
      <div className="recurring-actions">
        <button className="calm-button secondary" disabled={unavailable} onClick={() => onReview('not_recurring', owner)}>
          {action?.status === 'not_recurring' ? <LoaderCircle className="review-spinner" /> : <Repeat2 />} <span>Not recurring</span>
        </button>
        <button className="calm-button secondary" disabled={unavailable} onClick={() => onReview('ended', owner)}>
          {action?.status === 'ended' ? <LoaderCircle className="review-spinner" /> : <CircleStop />} <span>Ended</span>
        </button>
      </div>
    </section>
  );
}

export default function Recurring() {
  const { personId, label, switching } = usePersona();
  const { currency } = useCurrency();
  const [action, setAction] = useState<ReviewAction | null>(null);
  const [saveError, setSaveError] = useState('');
  const [retry, setRetry] = useState(0);
  const context = `${personId ?? 'household'}:${currency}`;
  const [result, setResult] = useState<{ context: string; data: RecurringData | null; error: boolean } | null>(null);
  const currentContext = useRef(context);
  currentContext.current = context;
  const data = result && (result.context === context || holdingPersonaLayout()) ? result.data : null;
  const disabled = action != null || result?.context !== context || Boolean(switching);
  const error = result?.context === context && result.error;

  useEffect(() => {
    let alive = true;
    getRecurring({ personId, display: currency }).then((data) => alive && setResult({ context, data, error: false }))
      .catch(() => alive && setResult({ context, data: null, error: true }))
      .finally(() => { if (alive) setAction(null); });
    return () => { alive = false; };
  }, [personId, currency, context, retry]);

  useEffect(() => { setAction(null); setSaveError(''); }, [context]);

  const review = async (vendor: string, status: ReviewStatus, owner?: number, exits = false) => {
    setAction({ vendor, owner, status, exiting: false });
    setSaveError('');
    try {
      await saveRecurringReview(vendor, status, owner);
      if (currentContext.current !== context) return;
      if (exits && allowsMotion()) {
        setAction({ vendor, owner, status, exiting: true });
        await new Promise(resolve => window.setTimeout(resolve, 150));
      }
      if (currentContext.current === context) setRetry(value => value + 1);
    } catch {
      if (currentContext.current === context) {
        setSaveError('Could not save this change. Please try again.');
        setAction(null);
      }
    }
  };

  if (error) return <div style={{ display: 'grid', gap: 16 }}><h1>Recurring · <PersonaName>{label}</PersonaName></h1><FinancialUnavailable retry={() => setRetry(value => value + 1)} /></div>;
  if (!data) return <Loading />;

  const { charges, committed, anomalies, bills_due } = data;

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <header style={{ display: "flex", alignItems: "baseline", gap: 12 }}>
        <h1 style={{ fontWeight: 800, letterSpacing: "-0.03em", fontSize: 24, margin: 0 }}>Recurring · <PersonaName>{label}</PersonaName></h1>
      </header>

      <section className="frosted-card" style={{ padding: 28, display: "flex", alignItems: "baseline", gap: 16, flexWrap: "wrap" }}>
        <div>
          <div style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--fl-muted)" }}>Estimated monthly recurring expenses</div>
          <div data-testid="committed-total" style={{ fontSize: 40, fontWeight: 800, letterSpacing: "-0.03em" }}><Count value={committed.total} format={formatMoney} /></div>
          <div style={{ color: "var(--fl-muted)", fontVariantNumeric: "tabular-nums" }}>≈ <Count value={committed.total * 12} format={formatMoney} /> per year</div>
        </div>
        <div style={{ marginLeft: "auto", textAlign: "right", color: "var(--fl-muted)", fontSize: 13 }}>
          <div>{charges.length} active {charges.length === 1 ? "charge" : "charges"}</div>
          <div><Count value={committed.fixed} format={formatMoney} /> fixed · <Count value={committed.variable} format={formatMoney} /> variable</div>
          {bills_due && bills_due.count > 0 && (
            <div data-testid="bills-due" style={{ marginTop: 4, color: "var(--fl-ink)", fontWeight: 700 }}>
              {bills_due.count} due this month · <Count value={bills_due.amount} format={formatMoney} />
            </div>
          )}
        </div>
      </section>

      {anomalies.length > 0 && (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {anomalies.map((a, i) => (
            <span key={`${a.vendor}-${a.type}-${i}`} style={{ ...badge, color: ANOMALY[a.type].color, borderColor: "currentColor" }}>
              {a.vendor} · {ANOMALY[a.type].label}
            </span>
          ))}
        </div>
      )}

      {saveError && <p role="alert">{saveError}</p>}
      {charges.length === 0 ? (
        <section className="frosted-card" style={{ padding: 32, textAlign: "center", color: "var(--fl-muted)" }}>
          No active recurring charges.
        </section>
      ) : (
        <div style={{ display: "grid", gap: 10 }}>
          {charges.map(c => <ChargeRow key={`${context}:${c.vendor}:${c.owners?.map(p => p.id).join(",")}`}
            c={c} personId={personId} disabled={disabled}
            action={action?.vendor === c.vendor && action.status !== "active" ? action : undefined}
            onReview={(status, owner) => review(c.vendor, status, owner, owner == null || (c.owners?.length ?? 0) < 2)} />)}
        </div>
      )}
      {!!data.reviews?.length && <details className="frosted-card" style={{ padding: 18 }}>
        <summary>Reviewed merchants ({data.reviews.length})</summary>
        {data.reviews.map(item => <div className="calm-row" key={`${item.person_id}-${item.vendor}`}>
          <span>{item.vendor} · {item.person} · {item.status === 'ended' ? 'Ended' : 'Not recurring'}</span>
          <button className="calm-button secondary review-restore" disabled={disabled}
            aria-label={`Restore ${item.vendor} for ${item.person}`} onClick={() => review(item.vendor, 'active', item.person_id)}>
            {action?.status === 'active' && action.vendor === item.vendor && action.owner === item.person_id ? <LoaderCircle className="review-spinner" /> : <RotateCcw />} Restore
          </button>
        </div>)}
      </details>}
    </div>
  );
}
