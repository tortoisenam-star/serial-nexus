import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Globe, Terminal, X } from 'lucide-react';
import { api } from '../api/client';

interface RemoteConnectModalProps {
  onClose: () => void;
}

export const RemoteConnectModal: React.FC<RemoteConnectModalProps> = ({ onClose }) => {
  const [lanUrls, setLanUrls] = useState<Array<{ iface: string; address: string; url: string }>>([]);
  const [selectedUrl, setSelectedUrl] = useState<string>(window.location.origin);
  const [qrSvg, setQrSvg] = useState<string>('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  useEffect(() => {
    void api.health().then((h) => {
      setLanUrls(h.lanUrls);
      if (h.lanUrls.length > 0) {
        setSelectedUrl(h.lanUrls[0].url);
      }
    });
  }, []);

  useEffect(() => {
    if (!selectedUrl) return;
    void QRCode.toString(selectedUrl, {
      type: 'svg',
      margin: 1,
      width: 146,
      color: { dark: '#111113', light: '#ffffff' },
    }).then(setQrSvg);
  }, [selectedUrl]);

  const mcpSnippet = JSON.stringify(
    {
      servers: {
        'serial-nexus': {
          type: 'http',
          url: `${selectedUrl}/mcp`,
        },
      },
    },
    null,
    2
  );

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  return (
    <div
      className="snx-modal-scrim fixed inset-0 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="snx-modal-card w-full max-w-xl rounded-2xl p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm snx-heading flex items-center gap-2">
            <Globe className="w-4 h-4" style={{ color: 'var(--accent-signal)' }} />
            <span>원격 웹 접속 & VS Code AI 에이전트(MCP) 연결</span>
          </h2>
          <button type="button" onClick={onClose} className="snx-btn p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* LAN URLs + QR */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
          <div className="sm:col-span-7 space-y-2.5 text-xs">
            <div style={{ color: 'var(--text-secondary)' }}>
              같은 네트워크 · 사내망 · VPN 내 어떤 기기에서도 로그인 없이 아래 주소로 즉시 접속할 수 있습니다.
            </div>
            <div className="space-y-1.5">
              {lanUrls.length === 0 && (
                <div
                  className="p-2.5 rounded-lg mono"
                  style={{
                    background: 'var(--bg-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  {window.location.origin}
                </div>
              )}
              {lanUrls.map((l) => {
                const active = selectedUrl === l.url;
                return (
                  <div
                    key={l.url}
                    onClick={() => setSelectedUrl(l.url)}
                    className="flex items-center justify-between px-3 py-2 rounded-lg cursor-pointer snx-press"
                    style={{
                      background: active ? 'var(--bg-selected)' : 'var(--bg-subtle)',
                      border: active
                        ? '1px solid var(--border-strong)'
                        : '1px solid var(--border-subtle)',
                    }}
                  >
                    <div>
                      <div className="mono font-semibold">{l.url}</div>
                      <div className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                        {l.iface}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void copyText(l.url, l.url);
                      }}
                      className="snx-btn p-1.5"
                      title="주소 복사"
                    >
                      {copiedKey === l.url ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div
            className="sm:col-span-5 flex flex-col items-center justify-center p-3 rounded-xl bg-white"
            style={{ border: '1px solid var(--border-subtle)' }}
          >
            <div dangerouslySetInnerHTML={{ __html: qrSvg }} />
            <span className="text-[10px] text-zinc-500 mt-1 mono">모바일 · 태블릿 스캔</span>
          </div>
        </div>

        {/* VS Code MCP Config */}
        <div
          className="space-y-2 text-xs pt-3.5"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5 text-emerald-500" />
              <span>VS Code / Cursor / Cline MCP 설정 (`.vscode/mcp.json`)</span>
            </span>
            <button
              type="button"
              onClick={() => void copyText('mcp', mcpSnippet)}
              className="snx-btn px-2 py-1 text-[11px]"
            >
              {copiedKey === 'mcp' ? (
                <Check className="w-3 h-3 text-emerald-500" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>{copiedKey === 'mcp' ? '복사됨' : '복사'}</span>
            </button>
          </div>
          <pre
            className="p-3 rounded-lg mono text-[11px] overflow-x-auto"
            style={{
              background: 'var(--bg-subtle)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {mcpSnippet}
          </pre>
        </div>
      </div>
    </div>
  );
};
