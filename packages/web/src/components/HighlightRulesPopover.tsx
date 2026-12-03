import React, { useEffect, useRef, useState } from 'react';
import { Highlighter, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import {
  DEFAULT_HIGHLIGHT_RULES,
  HIGHLIGHT_COLOR_LIST,
  HIGHLIGHT_COLORS,
  compilePattern,
  type HighlightColorId,
  type HighlightRule,
  type HighlightScope,
} from '../utils/logHighlight';

interface HighlightRulesPopoverProps {
  rules: HighlightRule[];
  onChange: (next: HighlightRule[]) => void;
}

export const HighlightRulesPopover: React.FC<HighlightRulesPopoverProps> = ({
  rules,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [pattern, setPattern] = useState('');
  const [scope, setScope] = useState<HighlightScope>('line');
  const [color, setColor] = useState<HighlightColorId>('cyan');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [isRegex, setIsRegex] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const activeCount = rules.filter((r) => r.enabled && r.pattern.trim()).length;

  const addRule = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = pattern.trim();
    if (!trimmed) return;
    const check = compilePattern(trimmed, { caseSensitive, wholeWord, isRegex });
    if (check.error) {
      setErr(check.error);
      return;
    }
    setErr(null);
    const next: HighlightRule = {
      id: `hl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      enabled: true,
      pattern: trimmed,
      scope,
      color,
      caseSensitive,
      wholeWord,
      isRegex,
    };
    onChange([next, ...rules]);
    setPattern('');
  };

  const toggleRule = (id: string) => {
    onChange(rules.map((r) => (r.id === id ? { ...r, enabled: !r.enabled } : r)));
  };

  const toggleScope = (id: string) => {
    onChange(
      rules.map((r) =>
        r.id === id ? { ...r, scope: r.scope === 'line' ? 'word' : 'line' } : r
      )
    );
  };

  const cycleColor = (id: string) => {
    onChange(
      rules.map((r) => {
        if (r.id !== id) return r;
        const idx = HIGHLIGHT_COLOR_LIST.findIndex((c) => c.id === r.color);
        const nextColor = HIGHLIGHT_COLOR_LIST[(idx + 1) % HIGHLIGHT_COLOR_LIST.length].id;
        return { ...r, color: nextColor };
      })
    );
  };

  const deleteRule = (id: string) => {
    onChange(rules.filter((r) => r.id !== id));
  };

  const resetDefaults = () => {
    onChange(DEFAULT_HIGHLIGHT_RULES.map((r) => ({ ...r })));
  };

  return (
    <div className="relative" ref={popRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="snx-btn px-2.5 py-1 text-xs"
        style={
          open || activeCount > 0
            ? {
                background: 'rgba(168, 85, 247, 0.14)',
                borderColor: 'rgba(168, 85, 247, 0.4)',
                color: '#d8b4fe',
              }
            : undefined
        }
        title="단어 / 라인 색상 하이라이트 규칙 관리"
      >
        <Highlighter className="w-3.5 h-3.5" />
        <span>하이라이트</span>
        {activeCount > 0 && (
          <span className="mono text-[10px] px-1 rounded bg-purple-500/20">{activeCount}</span>
        )}
      </button>

      {open && (
        <div
          className="snx-modal-card absolute left-0 top-full mt-1.5 z-50 w-[380px] max-w-[92vw] rounded-xl p-3 space-y-2.5 text-xs shadow-xl"
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1.5">
              <Highlighter className="w-3.5 h-3.5 text-purple-400" />
              단어 / 라인 하이라이트 규칙
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={resetDefaults}
                className="snx-btn px-1.5 py-0.5 text-[10.5px]"
                title="기본 프리셋으로 복원"
              >
                <RotateCcw className="w-3 h-3" /> 기본값
              </button>
              <button type="button" onClick={() => setOpen(false)} className="snx-btn p-1">
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>

          <form onSubmit={addRule} className="space-y-2">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={pattern}
                onChange={(e) => {
                  setPattern(e.target.value);
                  if (err) setErr(null);
                }}
                placeholder="키워드 또는 정규식 (예: CMD0B, FOTA, 0x20)"
                className="snx-input flex-1 min-w-0 px-2.5 py-1.5 rounded-lg text-xs mono"
              />
              <button type="submit" className="snx-btn-primary px-2.5 py-1.5 text-xs shrink-0">
                <Plus className="w-3.5 h-3.5" /> 추가
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setScope('line')}
                  className="snx-btn px-2 py-0.5 text-[11px]"
                  style={
                    scope === 'line'
                      ? {
                          background: 'rgba(59, 130, 246, 0.16)',
                          borderColor: 'rgba(59, 130, 246, 0.45)',
                          color: 'var(--accent-signal)',
                        }
                      : undefined
                  }
                >
                  라인 전체
                </button>
                <button
                  type="button"
                  onClick={() => setScope('word')}
                  className="snx-btn px-2 py-0.5 text-[11px]"
                  style={
                    scope === 'word'
                      ? {
                          background: 'rgba(59, 130, 246, 0.16)',
                          borderColor: 'rgba(59, 130, 246, 0.45)',
                          color: 'var(--accent-signal)',
                        }
                      : undefined
                  }
                >
                  단어만
                </button>

                <button
                  type="button"
                  onClick={() => setCaseSensitive((v) => !v)}
                  className="snx-btn px-1.5 py-0.5 mono text-[10.5px]"
                  style={
                    caseSensitive
                      ? { borderColor: 'var(--accent-signal)', color: 'var(--accent-signal)' }
                      : undefined
                  }
                  title="대소문자 구분 (Aa)"
                >
                  Aa
                </button>
                <button
                  type="button"
                  onClick={() => setWholeWord((v) => !v)}
                  className="snx-btn px-1.5 py-0.5 mono text-[10.5px]"
                  style={
                    wholeWord
                      ? { borderColor: 'var(--accent-signal)', color: 'var(--accent-signal)' }
                      : undefined
                  }
                  title="단어 단위 일치"
                >
                  |ab|
                </button>
                <button
                  type="button"
                  onClick={() => setIsRegex((v) => !v)}
                  className="snx-btn px-1.5 py-0.5 mono text-[10.5px]"
                  style={
                    isRegex
                      ? { borderColor: 'var(--accent-signal)', color: 'var(--accent-signal)' }
                      : undefined
                  }
                  title="정규식 사용 (.*)"
                >
                  .*
                </button>
              </div>

              <div className="flex items-center gap-1">
                {HIGHLIGHT_COLOR_LIST.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setColor(c.id)}
                    title={c.label}
                    className="w-4 h-4 rounded-full transition-transform"
                    style={{
                      backgroundColor: c.swatch,
                      transform: color === c.id ? 'scale(1.22)' : undefined,
                      boxShadow: color === c.id ? '0 0 0 2px var(--bg-panel), 0 0 0 3.5px #fff' : undefined,
                    }}
                  />
                ))}
              </div>
            </div>

            {err && <div className="text-[11px] text-rose-400">{err}</div>}
          </form>

          <div
            className="max-h-52 overflow-auto space-y-1 pt-1.5"
            style={{ borderTop: '1px solid var(--border-subtle)' }}
          >
            {rules.length === 0 && (
              <div className="py-4 text-center text-[11px]" style={{ color: 'var(--text-muted)' }}>
                등록된 하이라이트 규칙이 없습니다.
              </div>
            )}
            {rules.map((r) => {
              const theme = HIGHLIGHT_COLORS[r.color] ?? HIGHLIGHT_COLORS.yellow;
              return (
                <div
                  key={r.id}
                  className="flex items-center justify-between gap-1.5 px-2 py-1.5 rounded-lg"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                    opacity: r.enabled ? 1 : 0.45,
                  }}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      onChange={() => toggleRule(r.id)}
                      className="cursor-pointer shrink-0"
                    />
                    <button
                      type="button"
                      onClick={() => cycleColor(r.id)}
                      title="클릭하여 색상 변경"
                      className="w-3 h-3 rounded-full shrink-0 cursor-pointer"
                      style={{ backgroundColor: theme.swatch }}
                    />
                    <span
                      className="mono text-[11px] truncate font-medium"
                      style={{ color: theme.lineText }}
                      title={r.pattern}
                    >
                      {r.pattern}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => toggleScope(r.id)}
                      className="px-1.5 py-0.5 rounded text-[10px] mono"
                      style={{
                        background: theme.lineBg,
                        color: theme.lineText,
                        border: `1px solid ${theme.wordBorder}`,
                      }}
                      title="클릭하여 라인 전체 / 단어만 전환"
                    >
                      {r.scope === 'line' ? '라인' : '단어'}
                    </button>
                    {r.isRegex && (
                      <span className="mono text-[9.5px] px-1 rounded bg-white/5" style={{ color: 'var(--text-muted)' }}>
                        .*
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => deleteRule(r.id)}
                      className="p-0.5 rounded hover:text-rose-400"
                      style={{ color: 'var(--text-muted)' }}
                      title="규칙 삭제"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
