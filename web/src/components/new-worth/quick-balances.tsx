import { useId, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { apiSend, type Account, type AccountSnapshot } from "@/lib/api";
import "./quick-balances.css";

type Props = {
  accounts: Account[];
  initialDate?: string;
  histories?: Record<number, AccountSnapshot[] | null | undefined>;
  saving?: boolean;
  save: (request: Promise<unknown>, onSuccess?: () => void, message?: string) => void;
};

function localDay(offset = 0) {
  const now = new Date();
  now.setDate(now.getDate() + offset);
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(n => String(n).padStart(2, "0")).join("-");
}

const amount = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function QuickBalances({ accounts, initialDate, histories, saving, save }: Props) {
  const prefix = useId();
  const [open, setOpen] = useState(false);
  const [past, setPast] = useState(false);
  const [pastDate, setPastDate] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Record<number, string>>>({});
  const draftKey = past ? "past" : "today";
  const values = drafts[draftKey] ?? {};
  const setValues = (next: Record<number, string>) => setDrafts({ ...drafts, [draftKey]: next });
  const date = past ? pastDate : localDay();
  const yesterday = localDay(-1);
  const maxDate = initialDate && initialDate < yesterday ? initialDate : yesterday;
  const dateText = date ? new Date(date + "T12:00:00").toLocaleDateString("en-US", {
    month: "short", day: "numeric", year: "numeric",
  }) : "";
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const fields = useRef<(HTMLInputElement | null)[]>([]);
  const submit = useRef<HTMLButtonElement>(null);

  if (!accounts.length) return null;

  const balances = accounts.flatMap(({ id }) => {
    const value = values[id];
    return value ? [{ account_id: id, balance: Number(value) }] : [];
  });

  function changeOpen(next: boolean) {
    if (pending) return;
    if (next) {
      setPast(!!initialDate);
      setPastDate(initialDate || yesterday);
      setDrafts({});
      setFailed(false);
    }
    setOpen(next);
  }

  const canSave = !pending && !saving && !!date && (!past || date <= maxDate) && balances.length > 0;
  const count = `${balances.length} ${balances.length === 1 ? "balance" : "balances"}`;

  function saveValues() {
    if (!canSave) return;
    setPending(true);
    setFailed(false);
    const request = apiSend("POST", "/networth/balances", { date, balances });
    request.catch(() => {
      setPending(false);
      setFailed(true);
    });
    save(request, () => {
      setPending(false);
      setOpen(false);
    }, past ? `${count} saved to history for ${dateText}` : `${count} updated for today`);
  }

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger asChild>
        <button type="button" disabled={saving} className="calm-button secondary">
          {initialDate ? "Add past balances" : "Update balances"}
        </button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="qb-overlay" />
        <Dialog.Content className="qb-panel" onOpenAutoFocus={event => {
          event.preventDefault();
          fields.current[0]?.focus();
        }}>
          <form onSubmit={event => { event.preventDefault(); saveValues(); }}>
            <header>
              <Dialog.Title>{past ? "Add historical balances" : "Update today’s balances"}</Dialog.Title>
              {past ? <label>Past date <input type="date" required max={maxDate} disabled={pending} value={pastDate}
                onChange={event => setPastDate(event.target.value)} /></label> : <span>{dateText}</span>}
              <Dialog.Description>
                {past ? "Save entries for the selected date." : "Click a current value to reuse it."} Leave blank to skip. Enter moves down.
              </Dialog.Description>
            </header>
            <div className="qb-rows">
              {accounts.map((account, index) => {
                const { id, name, is_asset, kind } = account;
                const currency = account.currency || "USD";
                // The display balance can be converted. Only reuse native amounts.
                const current = account.original_balance;
                const recorded = histories?.[id]?.find(point => point.date.slice(0, 10) === date);
                return (
                  <div className="qb-row" key={id}>
                    <span>
                      <strong>{name}</strong>
                      <small>{is_asset ? "Asset" : "Debt"} · {kind.replaceAll("_", " ")}</small>
                    </span>
                    <span className="qb-current" id={`${prefix}-current-${id}`}>
                      <small>{past ? "On this date" : "Current"}</small>{" "}
                      {past ? (recorded && Number.isFinite(recorded.balance) ? amount.format(recorded.balance) : "—")
                        : current != null && Number.isFinite(current) ?
                        <button type="button" aria-label={"Reuse current value for " + name} disabled={pending}
                          onClick={() => {
                            setValues({ ...values, [id]: String(current) });
                            fields.current[index]?.focus();
                          }}>{amount.format(current)}</button> : "Unavailable"}
                    </span>
                    <span className="qb-entry">
                      <input type="number" inputMode="decimal" min="0" step="0.01"
                        aria-label={`${past ? "Past" : "Today’s"} balance for ${name} in ${currency}`}
                        aria-describedby={`${prefix}-current-${id}`}
                        ref={node => { fields.current[index] = node; }}
                        disabled={pending} value={values[id] ?? ""}
                        onChange={event => setValues({ ...values, [id]: event.target.value })}
                        onKeyDown={event => {
                          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                          event.preventDefault();
                          if (event.currentTarget.reportValidity()) {
                            (fields.current[index + 1] ?? submit.current)?.focus();
                          }
                        }}
                      />
                      {currency}
                    </span>
                  </div>
                );
              })}
            </div>
            <footer>
              {failed && <p role="alert">Could not save balances. Please try again.</p>}
              {!initialDate && <button type="button" className="calm-button secondary" disabled={pending}
                onClick={() => { setPast(!past); setFailed(false); }}>
                {past ? "Back to today" : "Add past balances"}
              </button>}
              <Dialog.Close type="button" className="calm-button quiet" disabled={pending}>Cancel</Dialog.Close>
              <button ref={submit} className="calm-button" type="submit"
                disabled={!canSave}>
                {pending ? "Saving…" : past ? "Save to history" : "Update today"}
              </button>
            </footer>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
