import type { PacketRecord } from '@serial-nexus/shared';

export type HighlightColorId =
  | 'rose'
  | 'amber'
  | 'yellow'
  | 'emerald'
  | 'cyan'
  | 'blue'
  | 'violet';

export type HighlightScope = 'word' | 'line';

export interface HighlightRule {
  id: string;
  enabled: boolean;
  pattern: string;
  scope: HighlightScope;
  color: HighlightColorId;
  caseSensitive: boolean;
  wholeWord: boolean;
  isRegex: boolean;
}

export interface HighlightColorTheme {
  id: HighlightColorId;
  label: string;
  swatch: string;
  lineBg: string;
  lineBorder: string;
  lineText: string;
  wordBg: string;
  wordText: string;
  wordBorder: string;
}

export const HIGHLIGHT_COLORS: Record<HighlightColorId, HighlightColorTheme> = {
  rose: {
    id: 'rose',
    label: '빨강',
    swatch: '#f43f5e',
    lineBg: 'transparent',
    lineBorder: '#f43f5e',
    lineText: '#fb7185',
    wordBg: 'transparent',
    wordText: '#fb7185',
    wordBorder: 'rgba(244, 63, 94, 0.55)',
  },
  amber: {
    id: 'amber',
    label: '주황',
    swatch: '#f97316',
    lineBg: 'transparent',
    lineBorder: '#f97316',
    lineText: '#fb923c',
    wordBg: 'transparent',
    wordText: '#fb923c',
    wordBorder: 'rgba(249, 115, 22, 0.55)',
  },
  yellow: {
    id: 'yellow',
    label: '노랑',
    swatch: '#eab308',
    lineBg: 'transparent',
    lineBorder: '#eab308',
    lineText: '#facc15',
    wordBg: 'transparent',
    wordText: '#facc15',
    wordBorder: 'rgba(234, 179, 8, 0.65)',
  },
  emerald: {
    id: 'emerald',
    label: '초록',
    swatch: '#10b981',
    lineBg: 'transparent',
    lineBorder: '#10b981',
    lineText: '#34d399',
    wordBg: 'transparent',
    wordText: '#34d399',
    wordBorder: 'rgba(16, 185, 129, 0.55)',
  },
  cyan: {
    id: 'cyan',
    label: '시안',
    swatch: '#06b6d4',
    lineBg: 'transparent',
    lineBorder: '#06b6d4',
    lineText: '#22d3ee',
    wordBg: 'transparent',
    wordText: '#22d3ee',
    wordBorder: 'rgba(6, 182, 212, 0.55)',
  },
  blue: {
    id: 'blue',
    label: '파랑',
    swatch: '#3b82f6',
    lineBg: 'transparent',
    lineBorder: '#3b82f6',
    lineText: '#60a5fa',
    wordBg: 'transparent',
    wordText: '#60a5fa',
    wordBorder: 'rgba(59, 130, 246, 0.55)',
  },
  violet: {
    id: 'violet',
    label: '보라',
    swatch: '#a855f7',
    lineBg: 'transparent',
    lineBorder: '#a855f7',
    lineText: '#c084fc',
    wordBg: 'transparent',
    wordText: '#c084fc',
    wordBorder: 'rgba(168, 85, 247, 0.55)',
  },
};

export const HIGHLIGHT_COLOR_LIST: HighlightColorTheme[] = Object.values(HIGHLIGHT_COLORS);

export const DEFAULT_HIGHLIGHT_RULES: HighlightRule[] = [
  {
    id: 'preset_err_line',
    enabled: true,
    pattern: '\\[E\\]|ERR|FAULT',
    scope: 'line',
    color: 'rose',
    caseSensitive: false,
    wholeWord: false,
    isRegex: true,
  },
  {
    id: 'preset_warn_line',
    enabled: true,
    pattern: '\\[W\\]|WARN',
    scope: 'line',
    color: 'amber',
    caseSensitive: false,
    wholeWord: false,
    isRegex: true,
  },
];

const RULES_STORAGE_KEY = 'snx_highlight_rules_v1';

export function loadHighlightRules(): HighlightRule[] {
  try {
    const raw = localStorage.getItem(RULES_STORAGE_KEY);
    if (!raw) return DEFAULT_HIGHLIGHT_RULES.map((r) => ({ ...r }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_HIGHLIGHT_RULES.map((r) => ({ ...r }));
    return parsed
      .filter((r): r is HighlightRule => Boolean(r && typeof r.id === 'string' && typeof r.pattern === 'string'))
      .map((r) => ({
        id: r.id,
        enabled: Boolean(r.enabled),
        pattern: r.pattern,
        scope: r.scope === 'line' ? 'line' : 'word',
        color: r.color in HIGHLIGHT_COLORS ? r.color : 'yellow',
        caseSensitive: Boolean(r.caseSensitive),
        wholeWord: Boolean(r.wholeWord),
        isRegex: Boolean(r.isRegex),
      }));
  } catch {
    return DEFAULT_HIGHLIGHT_RULES.map((r) => ({ ...r }));
  }
}

export function saveHighlightRules(rules: HighlightRule[]): void {
  try {
    localStorage.setItem(RULES_STORAGE_KEY, JSON.stringify(rules));
  } catch {
    // ignore storage errors
  }
}

export function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface SearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  isRegex: boolean;
}

export interface CompiledMatcher {
  regex: RegExp | null;
  error?: string;
}

export function compilePattern(pattern: string, opts: SearchOptions): CompiledMatcher {
  const trimmed = pattern.trim();
  if (!trimmed) return { regex: null };
  let source = opts.isRegex ? trimmed : escapeRegex(trimmed);
  if (opts.wholeWord) {
    source = `\\b(?:${source})\\b`;
  }
  const flags = opts.caseSensitive ? 'g' : 'gi';
  try {
    return { regex: new RegExp(source, flags) };
  } catch (err) {
    return { regex: null, error: err instanceof Error ? err.message : 'Invalid regex' };
  }
}

export function testMatcher(matcher: RegExp | null, text: string): boolean {
  if (!matcher || !text) return false;
  matcher.lastIndex = 0;
  return matcher.test(text);
}

export function packetMatchesMatcher(p: PacketRecord, matcher: RegExp | null): boolean {
  if (!matcher) return true;
  return (
    testMatcher(matcher, p.summary) ||
    testMatcher(matcher, p.rawHex) ||
    testMatcher(matcher, p.rawAscii) ||
    testMatcher(matcher, p.portLabel)
  );
}

export interface CompiledHighlightRule {
  rule: HighlightRule;
  regex: RegExp;
  theme: HighlightColorTheme;
}

export function compileHighlightRules(rules: HighlightRule[]): CompiledHighlightRule[] {
  const out: CompiledHighlightRule[] = [];
  for (const rule of rules) {
    if (!rule.enabled || !rule.pattern.trim()) continue;
    const { regex } = compilePattern(rule.pattern, {
      caseSensitive: rule.caseSensitive,
      wholeWord: rule.wholeWord,
      isRegex: rule.isRegex,
    });
    if (regex) {
      out.push({
        rule,
        regex,
        theme: HIGHLIGHT_COLORS[rule.color] ?? HIGHLIGHT_COLORS.yellow,
      });
    }
  }
  return out;
}

export function resolveLineHighlight(
  p: PacketRecord,
  compiledRules: CompiledHighlightRule[]
): HighlightColorTheme | null {
  for (const item of compiledRules) {
    if (item.rule.scope !== 'line') continue;
    if (packetMatchesMatcher(p, item.regex)) {
      return item.theme;
    }
  }
  return null;
}

export interface HighlightSegment {
  text: string;
  highlight?: {
    bg: string;
    text: string;
    border: string;
    isSearch?: boolean;
  };
}

export function tokenizeHighlights(
  text: string,
  compiledRules: CompiledHighlightRule[],
  searchRegex: RegExp | null
): HighlightSegment[] {
  if (!text) return [];

  const wordRules = compiledRules.filter((r) => r.rule.scope === 'word');
  if (wordRules.length === 0 && !searchRegex) {
    return [{ text }];
  }

  interface MatchSpan {
    start: number;
    end: number;
    priority: number; // higher wins (search = 100)
    bg: string;
    color: string;
    border: string;
    isSearch?: boolean;
  }

  const matches: MatchSpan[] = [];

  const collectMatches = (
    re: RegExp,
    priority: number,
    bg: string,
    color: string,
    border: string,
    isSearch?: boolean
  ) => {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    let guard = 0;
    while ((m = re.exec(text)) !== null && guard < 200) {
      guard++;
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      matches.push({
        start: m.index,
        end: m.index + m[0].length,
        priority,
        bg,
        color,
        border,
        isSearch,
      });
    }
  };

  wordRules.forEach((item, idx) => {
    collectMatches(
      item.regex,
      idx + 1,
      item.theme.wordBg,
      item.theme.wordText,
      item.theme.wordBorder,
      false
    );
  });

  if (searchRegex) {
    const t = HIGHLIGHT_COLORS.yellow;
    collectMatches(searchRegex, 100, t.wordBg, t.wordText, t.wordBorder, true);
  }

  if (matches.length === 0) return [{ text }];

  // Sort by start ascending, then higher priority first, then longer match first
  matches.sort((a, b) => a.start - b.start || b.priority - a.priority || b.end - a.end);

  const segments: HighlightSegment[] = [];
  let cursor = 0;

  for (const m of matches) {
    if (m.start < cursor) continue;
    if (m.start > cursor) {
      segments.push({ text: text.slice(cursor, m.start) });
    }
    segments.push({
      text: text.slice(m.start, m.end),
      highlight: {
        bg: m.bg,
        text: m.color,
        border: m.border,
        isSearch: m.isSearch,
      },
    });
    cursor = m.end;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor) });
  }

  return segments;
}
