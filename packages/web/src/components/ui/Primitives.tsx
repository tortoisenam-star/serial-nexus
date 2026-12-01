import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export const BrandMark: React.FC<{ className?: string }> = ({ className = 'w-6 h-6' }) => (
  <svg
    viewBox="0 0 28 28"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <rect
      x="1.5"
      y="1.5"
      width="25"
      height="25"
      rx="6.5"
      fill="var(--bg-elevated)"
      stroke="var(--border-strong)"
      strokeWidth="1.2"
    />
    <path
      d="M5.5 14H8.5L10.5 9.5L13.5 18.5L16.5 11.5L18.5 14H22.5"
      stroke="var(--text-primary)"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <circle cx="22.5" cy="14" r="1.5" fill="var(--accent-signal)" />
  </svg>
);

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  title?: string;
}

interface SegmentedControlProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: 'xs' | 'sm';
  className?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'sm',
  className = '',
}: SegmentedControlProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [thumb, setThumb] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });
  const animateRef = useRef(false);

  const measure = useCallback(() => {
    const container = containerRef.current;
    const activeBtn = btnRefs.current[value];
    if (!container || !activeBtn) return;
    const cRect = container.getBoundingClientRect();
    const bRect = activeBtn.getBoundingClientRect();
    setThumb({
      left: bRect.left - cRect.left,
      width: bRect.width,
      ready: true,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
    if (!animateRef.current) {
      const raf = requestAnimationFrame(() => {
        animateRef.current = true;
      });
      return () => cancelAnimationFrame(raf);
    }
  }, [measure, options.length]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  const padCls = size === 'xs' ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1 text-xs';

  return (
    <div
      ref={containerRef}
      role="tablist"
      className={`relative inline-flex items-center p-[3px] rounded-lg select-none ${className}`}
      style={{
        background: 'var(--bg-seg-track)',
        border: '1px solid var(--border-subtle)',
      }}
    >
      {thumb.ready && (
        <div
          aria-hidden="true"
          className="absolute top-[3px] bottom-[3px] left-0 rounded-[6px] pointer-events-none"
          style={{
            width: `${thumb.width}px`,
            transform: `translate3d(${thumb.left}px, 0, 0)`,
            background: 'var(--bg-seg-thumb)',
            boxShadow: 'var(--shadow-seg-thumb)',
            transition: animateRef.current
              ? 'transform 200ms var(--ease-out), width 200ms var(--ease-out)'
              : 'none',
          }}
        />
      )}
      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            ref={(node) => {
              btnRefs.current[opt.id] = node;
            }}
            type="button"
            role="tab"
            aria-selected={active}
            title={opt.title}
            onClick={() => onChange(opt.id)}
            className={`relative z-10 inline-flex items-center gap-1.5 rounded-[6px] font-medium whitespace-nowrap cursor-pointer snx-press ${padCls}`}
            style={{
              color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
            }}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
  title?: string;
}

export const Switch: React.FC<SwitchProps> = ({ checked, onChange, label, title }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    title={title || label}
    onClick={() => onChange(!checked)}
    className="inline-flex items-center gap-2 cursor-pointer select-none snx-press"
  >
    <span
      className="relative inline-flex items-center w-8 h-[18px] rounded-full shrink-0"
      style={{
        background: checked ? 'var(--switch-track-on)' : 'var(--switch-track-off)',
        transition: 'background-color 160ms var(--ease-out)',
        boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.22)',
      }}
    >
      <span
        className="inline-block w-3.5 h-3.5 rounded-full bg-white shadow"
        style={{
          transform: checked ? 'translate3d(16px, 0, 0)' : 'translate3d(2px, 0, 0)',
          transition: 'transform 160ms var(--ease-out)',
        }}
      />
    </span>
    {label && (
      <span className="text-xs font-medium" style={{ color: 'var(--text-primary)' }}>
        {label}
      </span>
    )}
  </button>
);
