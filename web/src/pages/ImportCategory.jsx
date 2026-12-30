import { useId, useRef, useState } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { ChevronDown } from 'lucide-react';

export default function ImportCategory({ label, value = '', categories, onChange }) {
  const listId = useId();
  const editor = useRef(null);
  const anchor = useRef(null);
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [active, setActive] = useState(-1);
  const query = filter.trim().toLowerCase();
  // Keep the live draft out of the options while preserving exact matches.
  const [choices, setChoices] = useState(categories);
  const matches = query ? choices.filter(name => name.toLowerCase().includes(query))
    .sort((a, b) => Number(b.toLowerCase().startsWith(query)) - Number(a.toLowerCase().startsWith(query))) : categories;
  const expanded = open && matches.length > 0;
  const optionId = index => listId + '-' + index;

  function show(text = '') {
    if (!query || !open || !text) setChoices(categories);
    setFilter(text);
    setActive(text.trim() ? 0 : -1);
    setOpen(true);
  }

  function choose(name) {
    onChange(name);
    setOpen(false);
    editor.current.focus();
  }

  function acceptSuggestion() {
    if (expanded && query && matches[active]) onChange(matches[active]);
    setOpen(false);
  }

  function navigate(event) {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      event.preventDefault();
      if (!expanded) show();
      const count = expanded ? matches.length : categories.length;
      const next = key === 'ArrowDown' ? Math.min(active < 0 || !expanded ? 0 : active + 1, count - 1)
        : active <= 0 || !expanded ? count - 1 : active - 1;
      setActive(next);
      document.getElementById(optionId(next))?.scrollIntoView?.({ block: 'nearest' });
    } else if (key === 'Enter') {
      event.preventDefault();
      if (expanded && matches[active]) choose(matches[active]);
      else setOpen(false);
    } else if (key === 'Escape' && expanded) {
      event.preventDefault();
      setOpen(false);
    }
  }

  return <Popover.Root open={expanded} onOpenChange={setOpen}>
    <Popover.Anchor asChild>
      <div ref={anchor} className="import-picker">
        <div className="import-editor">
          <span aria-hidden="true">{value || 'Category'}{' '}</span>
          <textarea ref={editor} rows={1} placeholder="Category" value={value || ''}
            role="combobox" aria-label={'Category for ' + label} aria-autocomplete="list"
            aria-expanded={expanded} aria-controls={expanded ? listId : undefined}
            aria-activedescendant={expanded && matches[active] ? optionId(active) : undefined}
            onClick={() => { if (!expanded) show(); }}
            onBlur={acceptSuggestion}
            onKeyDown={navigate}
            onChange={event => {
              const text = event.target.value.replace(/[\r\n]+/g, ' ');
              onChange(text);
              show(text);
            }} />
        </div>
        <button type="button" tabIndex={-1} aria-label={'Choose existing category for ' + label}
          aria-expanded={expanded} aria-haspopup="listbox"
          onMouseDown={event => event.preventDefault()}
          onClick={() => {
            editor.current.focus();
            if (expanded && !query) setOpen(false);
            else show();
          }}>
          <ChevronDown size={15} aria-hidden />
        </button>
      </div>
    </Popover.Anchor>
    <Popover.Portal>
      <Popover.Content className="import-suggestions" role="listbox" id={listId}
        aria-label="Existing categories" sideOffset={4} collisionPadding={8}
        onOpenAutoFocus={event => event.preventDefault()}
        onCloseAutoFocus={event => event.preventDefault()}
        onInteractOutside={event => {
          if (anchor.current?.contains(event.target)) event.preventDefault();
          else acceptSuggestion();
        }}>
        {matches.map((name, index) =>
          <div key={name} id={optionId(index)} role="option" aria-selected={index === active}
            onMouseDown={event => event.preventDefault()} onClick={() => choose(name)}>
            {name}
          </div>)}
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}
