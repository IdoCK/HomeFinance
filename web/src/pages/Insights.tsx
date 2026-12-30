import { PersonaName } from "@/components/period-motion";
import { useEffect, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { getInsightsPreview, generateInsights, type InsightsPreview } from "@/lib/api";
import { usePersona } from "@/lib/persona";

export default function Insights() {
  const { personId, label } = usePersona();
  return <ProfileInsights key={personId ?? "household"} personId={personId} label={label} />;
}

function ProfileInsights({ personId, label }: { personId?: number; label: string }) {
  const [preview, setPreview] = useState<InsightsPreview | null>(null);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    getInsightsPreview(personId).then(value => alive && setPreview(value)).catch(() => alive && setError('Could not prepare the preview. Try reopening Insights.'));
    return () => { alive = false; };
  }, [personId]);

  const available = preview?.available ?? false;

  const generate = async () => {
    if (!consent || !available || loading) return;
    setError('');
    setLoading(true);
    try {
      const { text } = await generateInsights(personId);
      setResult(text);
    } catch {
      setError('Could not generate insights. Check Claude Code and try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={{ display: "grid", gap: 16, maxWidth: 860 }}>
      <header><h1 className="insights-title">AI insights · <PersonaName>{label}</PersonaName></h1>
        <p>When you generate insights, HomeFinance rebuilds the financial summary for {label} and sends it to Claude through Claude Code.</p>
      </header>
      {error && <p role="alert">{error}</p>}
      <details open className="frosted-card" style={{ padding: 16 }}>
        <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 600, color: "var(--fl-muted)" }}>
          Preview the current summary
        </summary>
        <pre style={{
          maxHeight: 250, overflow:"auto", marginTop: 12, fontSize: 13, lineHeight: 1.5, whiteSpace: "pre-wrap",
          wordBreak: "break-word", color: "var(--fl-ink)", fontFamily: "ui-monospace, monospace",
        }}>
          {preview?.payload ?? (error ? "Preview unavailable." : "Loading…")}
        </pre>
      </details>

      {preview && !available && <p>Install Claude Code to enable live insights with your Claude subscription.</p>}
      {available && <p id="insights-privacy">People appear under generic labels. Category and goal names are shared as written and may identify you. Review them before sharing.</p>}
      {available && <label className="calm-check"><input type="checkbox" aria-describedby="insights-privacy" checked={consent} disabled={loading} onChange={event=>setConsent(event.target.checked)}/>I agree to send the current summary for {label} to Claude.</label>}
      <button className="calm-button" style={{justifySelf:'start'}} onClick={generate} disabled={!available || !consent || loading}>{loading?'Generating…':'Generate insights'}</button>
      {result !== null && (
        <section className="frosted-card" style={{ padding: 24 }}>
          <div style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--fl-muted)", marginBottom: 12 }}>
            Your insights
          </div>
          <div className="insights-prose">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{result}</ReactMarkdown>
          </div>
        </section>
      )}
    </div>
  );
}
