import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption {
  value: string;
  label: string;
}

interface SelectProps {
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  ariaLabel?: string;
  className?: string;
  disabled?: boolean;
}

/**
 * Design-system select: a button + popover menu (never the native OS popup),
 * with arrow-key navigation, Enter to select, and Escape/outside-click to close.
 */
export const Select: React.FC<SelectProps> = ({ value, options, onChange, ariaLabel, className, disabled }) => {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));
  const selected = options[selectedIndex];

  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex);
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) close();
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [open, selectedIndex, close]);

  const choose = (index: number) => {
    const option = options[index];
    if (!option) return;
    onChange(option.value);
    close();
    buttonRef.current?.focus();
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        setActiveIndex(selectedIndex);
        setOpen(true);
      }
      return;
    }
    if (event.key === 'ArrowDown') { event.preventDefault(); setActiveIndex((i) => Math.min(options.length - 1, i + 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActiveIndex((i) => Math.max(0, i - 1)); }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(activeIndex); }
    else if (event.key === 'Escape') { event.preventDefault(); close(); buttonRef.current?.focus(); }
    else if (event.key === 'Tab') { close(); }
  };

  return (
    <div ref={rootRef} className={`ds-select-root ${className || ''}`}>
      <button
        ref={buttonRef}
        type="button"
        className="ds-select-btn"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled || options.length === 0}
        onClick={() => { if (!disabled) { setActiveIndex(selectedIndex); setOpen((v) => !v); } }}
        onKeyDown={onKeyDown}
      >
        <span>{selected?.label || 'Select'}</span>
        <ChevronDown size={13} className={`ds-select-chevron ${open ? 'open' : ''}`} />
      </button>
      {open && (
        <div className="ds-menu" role="listbox" aria-label={ariaLabel} onKeyDown={onKeyDown}>
          {options.map((option, index) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={`ds-menu-item ${index === activeIndex ? 'active' : ''} ${option.value === value ? 'selected' : ''}`}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(index)}
            >
              <span>{option.label}</span>
              {option.value === value && <Check size={13} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
