import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertDialog, Popover } from 'radix-ui';
import { ChevronLeft, ChevronRight, ListChecks, Plus, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { apiGet, apiSend } from '@/lib/api';
import './monthly-checklist.css';

function monthOf(date = new Date()) {
  return date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
}

function Completion({ done }) {
  const gradient = useId();
  const initial = useRef(done);
  const [animate, setAnimate] = useState(false);
  useLayoutEffect(() => {
    if (initial.current !== done) setAnimate(true);
  }, [done]);
  return <svg className="mc-circle" viewBox="0 0 28 28" aria-hidden="true" data-animate={animate} data-done={done}>
    <defs>
      <linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="14" y1="2" x2="14" y2="-8">
        <stop stopColor="#12ab71" /><stop offset=".55" stopColor="#f3bd26" /><stop offset="1" stopColor="#ee5648" />
      </linearGradient>
    </defs>
    <circle cx="14" cy="14" r="11" stroke="currentColor" strokeWidth="1.6" fill="none" />
    <g className="mc-result" strokeLinecap="round" strokeLinejoin="round" fill="none">
      <circle className="mc-disc" cx="14" cy="14" r="11" />
      <circle className="mc-stroke" cx="14" cy="14" r="11" pathLength="100" transform="rotate(-90 14 14)" strokeWidth="2.6" />
      <path className="mc-tick" d="M8.7 14.3l3.6 3.6 7.2-8" stroke="white" strokeWidth="2.6" pathLength="100" />
      <path className="mc-rays" stroke={'url(#' + gradient + ')'} strokeWidth="2.2" d="M14 0v-8 M10 1L5 -5 M18 1l5 -6" />
    </g>
  </svg>;
}

function RemoveItem({ item, remove, busy }) {
  return <AlertDialog.Root>
    <AlertDialog.Trigger className="mc-icon mc-delete" aria-label={'Delete ' + item.name} disabled={busy}>
      <Trash2 size={16} aria-hidden />
    </AlertDialog.Trigger>
    <AlertDialog.Portal>
      <AlertDialog.Overlay className="mc-scrim" />
      <AlertDialog.Content className="mc-confirm">
        <AlertDialog.Title>Are you sure?</AlertDialog.Title>
        <AlertDialog.Description>
          Remove <strong>{item.name}</strong> from your recurring checklist?
          {item.account_id ? ' Your account and balance history will stay in Net worth.' : ' This also removes its past checkmarks.'}
        </AlertDialog.Description>
        <div>
          <AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
          <AlertDialog.Action onClick={remove}>Delete</AlertDialog.Action>
        </div>
      </AlertDialog.Content>
    </AlertDialog.Portal>
  </AlertDialog.Root>;
}

function ChecklistBody({ owner, name }) {
  const [today, setToday] = useState(() => monthOf());
  const [past, setPast] = useState(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState('');
  const plus = useRef(null);
  const scroll = useRef(null);
  const month = past ?? today;
  const date = new Date(month + '-01T12:00:00');
  const move = by => {
    const next = monthOf(new Date(date.getFullYear(), date.getMonth() + by, 1));
    setPast(next === today ? null : next);
  };
  useEffect(() => {
    const refresh = () => setToday(monthOf());
    const timer = setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, []);
  const client = useQueryClient();
  const key = ['checklist', owner, month];
  const path = '/checklist/' + owner + '/' + month;
  const list = useQuery({ queryKey: key, queryFn: () => apiGet(path), refetchOnMount: 'always', staleTime: 0 });
  const finishAdding = () => {
    setAdding(false);
    setDraft('');
    plus.current?.focus();
  };
  const save = useMutation({
    mutationFn: change => apiSend('POST', path, change),
    onMutate: () => client.cancelQueries({ queryKey: key }),
    onSuccess: (updated, change) => {
      client.setQueryData(key, updated);
      if (change.action !== 'check') {
        client.invalidateQueries({ queryKey: ['checklist', owner], refetchType: 'none' });
        if (change.action !== 'remove') finishAdding();
        toast.success(change.action === 'remove' ? 'Checklist item removed' : 'Checklist item added');
      }
    },
    onError: () => {
      toast.error('Could not update the checklist');
      client.invalidateQueries({ queryKey: key });
    },
  });
  const busy = save.isPending;
  const items = list.data?.filter(i => !i.hidden) ?? [];
  const hidden = list.data?.filter(i => i.hidden) ?? [];
  const count = items.filter(i => i.done).length;
  const duplicate = list.data?.some(i => i.name.toLowerCase() === draft.trim().toLowerCase());
  return <>
    <div className="mc-heading">
      <h2>Monthly checklist</h2>
      <button ref={plus} className="mc-icon mc-add" aria-label="Add checklist item" aria-expanded={adding}
        disabled={!list.data} onClick={() => {
          if (adding) finishAdding();
          else {
            scroll.current.scrollTop = 0;
            setAdding(true);
          }
        }}><Plus size={19} /></button>
      <Popover.Close className="mc-icon" aria-label="Close checklist"><X size={18} /></Popover.Close>
    </div>
    <div className="mc-month">
      <button className="mc-icon" aria-label="Previous checklist month" disabled={busy} onClick={() => move(-1)}><ChevronLeft size={19}/></button>
      <strong aria-live="polite">{date.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</strong>
      <button className="mc-icon" aria-label="Next checklist month" disabled={busy || month === today} onClick={() => move(1)}><ChevronRight size={19}/></button>
      <span role="status">{name}{list.data && ' · ' + count + ' of ' + items.length}</span>
    </div>
    <div className="mc-meter"><div style={{ width: (items.length ? count / items.length * 100 : 0) + '%' }} /></div>
    <div className="mc-scroll" ref={scroll}>
      {adding && <form onSubmit={event => {
        event.preventDefault();
        if (draft.trim() && !duplicate && !busy) save.mutate({ action: 'add', name: draft.trim() });
      }}>
        <div><input autoFocus value={draft} maxLength={100} placeholder="New recurring item" aria-label="New recurring item"
          onChange={e => setDraft(e.target.value)} onKeyDown={e => {
            if (e.key === 'Escape') { e.preventDefault(); finishAdding(); }
          }} />
          <button type="submit" disabled={busy || !draft.trim() || duplicate}>Add</button>
        </div>
        {duplicate && <p role="alert">This item is already on your list or available to restore.</p>}
        {hidden.map(i => <button key={i.id} type="button" disabled={busy} className="mc-restore"
          onClick={() => save.mutate({ action: 'restore', item: i.id })}><Plus size={14} />Restore {i.name}</button>)}
      </form>}
      {list.isPending && <p role="status">Loading checklist…</p>}
      {list.isError && <button onClick={() => list.refetch()}>Couldn’t load checklist. Try again</button>}
      {list.data && !items.length && !adding && <p>Use + to add your first monthly item.</p>}
      <ul>{items.map(item => <li key={month + item.id}>
        <button className="mc-item" role="checkbox" aria-checked={item.done} aria-disabled={busy}
          onClick={() => !busy && save.mutate({ action: 'check', item: item.id, done: !item.done })}>
          <Completion done={item.done} />
          <span>{item.name}</span>
        </button>
        <RemoveItem item={item} busy={busy} remove={() => save.mutate({ action: 'remove', item: item.id })} />
      </li>)}</ul>
    </div>
    <p className="mc-foot">Balances count in their recorded month. Statements count in the month of the last posted transaction.</p>
  </>;
}

export function MonthlyChecklist({ owner, name, disabled, onOpen }) {
  return <Popover.Root onOpenChange={open => { if (open) onOpen(); }}>
    <Popover.Trigger disabled={disabled} title={disabled ? 'Available in a personal view in the Windows app' : undefined}>
      <ListChecks size={20} aria-hidden />Checklist
    </Popover.Trigger>
    <Popover.Portal>
      <Popover.Content align="end" sideOffset={12} collisionPadding={10} className="mc-panel" aria-label="Monthly checklist">
        {!disabled && <ChecklistBody owner={owner} name={name} />}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
