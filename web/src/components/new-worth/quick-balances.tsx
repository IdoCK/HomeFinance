import { useId, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { apiSend, type Account } from "@/lib/api";
import "./quick-balances.css";

type Props = {
  accounts: Account[];
  initialDate?: string;
  save: (request: Promise<unknown>, onSuccess?: () => void) => void;
};

function localToday() {
  const now = new Date();
  return [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(n => String(n).padStart(2, "0")).join("-");
}

const amount = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function QuickBalances({ accounts, initialDate, save }: Props) {
  const prefix = useId();
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState("");
  const [values, setValues] = useState<Record<number, string>>({});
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
      setDate(initialDate || localToday());
      setValues({});
      setFailed(false);
    }
    setOpen(next);
  }

  function saveValues() {
    if (pending || !date || !balances.length) return;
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
    });
  }

  return (
    <Dialog.Root open={open} onOpenChange={changeOpen}>
      <Dialog.Trigger asChild>
        <button type="button" className="calm-button secondary">Update values</button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="qb-overlay" />
        <Dialog.Content className="qb-panel" onOpenAutoFocus={event => {
          event.preventDefault();
          fields.current[0]?.focus();
        }}>
          <form onSubmit={event => { event.preventDefault(); saveValues(); }}>
            <header>
              <Dialog.Title>Update values</Dialog.Title>
              <label>Date <input type="date" required max={localToday()} disabled={pending} value={date}
                onChange={event => setDate(event.target.value)} /></label>
              <Dialog.Description>
                Click a current value to reuse it. Leave blank to skip. Enter moves down.
              </Dialog.Description>
            </header>
            <div className="qb-rows">
              {accounts.map((account, index) => {
                const { id, name, is_asset, kind } = account;
                const currency = account.currency || "USD";
                const current = account.original_balance;
                return (
                  <div className="qb-row" key={id}>
                    <span>
                      <strong>{name}</strong>
                      <small>{is_asset ? "Asset" : "Debt"} · {kind.replaceAll("_", " ")}</small>
                    </span>
                    <span className="qb-current" id={`${prefix}-current-${id}`}>
                      <small>Current</small>{" "}
                      {current != null && Number.isFinite(current) ?
                        <button type="button" aria-label={"Reuse current value for " + name} disabled={pending}
                          onClick={() => {
                            setValues({ ...values, [id]: String(current) });
                            fields.current[index]?.focus();
                          }}>{amount.format(current)}</button> : "Unavailable"}
                    </span>
                    <span className="qb-entry">
                      <input type="number" inputMode="decimal" min="0" step="0.01"
                        aria-label={`New value for ${name} in ${currency}`}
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
              {failed && <p role="alert">Could not save values. Please try again.</p>}
              <Dialog.Close className="calm-button quiet" disabled={pending}>Cancel</Dialog.Close>
              <button ref={submit} className="calm-button" type="submit"
                disabled={pending || !date || !balances.length}>
                {pending ? "Saving…" : "Save"}
              </button>
            </footer>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
