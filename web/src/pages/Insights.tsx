import { PersonaName } from "@/components/period-motion";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { getInsightsPreview, generateInsights, type InsightsPreview } from "@/lib/api";
import { usePersona } from "@/lib/persona";

export default function Insights() {
  const { personId, label } = usePersona();
  const [preview, setPreview] = useState<InsightsPreview | null>(null);
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Reload the privacy preview whenever the persona changes — the payload differs
  // per person (and Joint sends the whole household).
  const scope = useRef(personId);
  scope.current = personId;
  useEffect(() => {
    let alive = true;
    setConsent(false);
    setError('');
    setPreview(null);
    setResult(null);
    setLoading(false);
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
      if (scope.current === personId) setResult(text);
    } catch {
      if (scope.current === personId) setError('Could not generate insights. Check Claude Code and try again.');
    } finally {
      if (scope.current === personId) setLoading(false);
    }
  };

  return (
    <div style={{ display: "grid", gap: 16, maxWidth: 860 }}>
      <header><h1 className="insights-title">AI insights · <PersonaName>{label}</PersonaName></h1>
        <p>Generating insights sends the financial summary below to Claude through Claude Code. Review the data before sharing it.</p>
      </header>
      {error && <p role="alert">{error}</p>}
      <details open className="frosted-card" style={{ padding: 16 }}>
        <summary style={{ cursor: "pointer", fontSize: 13, fontWeight: 600, color: "var(--fl-muted)" }}>
          See exactly what's sent
        </summary>
        <pre style={{
          maxHeight: 250, overflow:"auto", marginTop: 12, fontSize: 13, lineHeight: 1.5, whiteSpace: "pre-wrap",
          wordBreak: "break-word", color: "var(--fl-ink)", fontFamily: "ui-monospace, monospace",
        }}>
          {preview?.payload ?? "Loading…"}
        </pre>
      </details>

      {preview && !available && <p>Install Claude Code to enable live insights with your Claude subscription.</p>}
      {available && <label className="calm-check"><input type="checkbox" checked={consent} disabled={loading} onChange={event=>setConsent(event.target.checked)}/>I agree to send this summary to Claude.</label>}
      <button className="calm-button" style={{justifySelf:'start'}} onClick={generate} disabled={!available || !consent || loading}>{loading?'Generating…':'Generate insights'}</button>
      {result !== null && (
        <section className="frosted-card" style={{ padding: 24 }}>
          <div style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: "0.08em", color: "var(--fl-muted)", marginBottom: 12 }}>
            Your insights
          </div>
          <div className="insights-prose">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{result}</ReactMarkdown>
          </div>
          <div style={{ marginTop: 16, fontSize: 12, color: "var(--fl-muted)" }}>
            Generated from anonymized aggregates only.
          </div>
        </section>
      )}
    </div>
  );
}
