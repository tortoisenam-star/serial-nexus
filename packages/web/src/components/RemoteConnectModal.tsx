import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Globe, Terminal, X } from 'lucide-react';
import { api } from '../api/client';
import { useNexusStore } from '../store/useNexusStore';

interface RemoteConnectModalProps {
  onClose: () => void;
}

export const RemoteConnectModal: React.FC<RemoteConnectModalProps> = ({ onClose }) => {
  const darkTheme = useNexusStore((s) => s.darkTheme);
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
      width: 150,
      color: { dark: '#0f172a', light: '#ffffff' },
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
    <div className="fixed inset-0 z-50 bg-black/65 flex items-center justify-center p-4">
      <div
        className={`w-full max-w-xl rounded-xl border p-5 shadow-2xl space-y-4 ${
          darkTheme ? 'bg-slate-900 border-slate-700 text-slate-100' : 'bg-white border-slate-300 text-slate-900'
        }`}
      >
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold flex items-center gap-2">
            <Globe className="w-4 h-4 text-sky-400" /> 원격 웹 접속 & VS Code AI 에이전트(MCP) 연결
          </h2>
          <button onClick={onClose} className="p-1 rounded hover:bg-slate-800 text-slate-400">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* LAN URLs + QR */}
        <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
          <div className="sm:col-span-7 space-y-2 text-xs">
            <div className="text-slate-400">
              같은 공유기 / 사내망 / VPN의 PC·태블릿·스마트폰에서 로그인 없이 아래 주소로 즉시 접속할 수 있습니다:
            </div>
            <div className="space-y-1.5">
              {lanUrls.length === 0 && (
                <div className="p-2 rounded border border-slate-700 mono">{window.location.origin}</div>
              )}
              {lanUrls.map((l) => (
                <div
                  key={l.url}
                  onClick={() => setSelectedUrl(l.url)}
                  className={`flex items-center justify-between px-2.5 py-1.5 rounded border cursor-pointer ${
                    selectedUrl === l.url
                      ? 'border-sky-500 bg-sky-500/15'
                      : 'border-slate-700 bg-slate-950/50'
                  }`}
                >
                  <div>
                    <div className="mono font-semibold text-sky-400">{l.url}</div>
                    <div className="text-[10px] text-slate-500">{l.iface}</div>
                  </div>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void copyText(l.url, l.url);
                    }}
                    className="p-1 rounded hover:bg-slate-800 text-slate-300"
                    title="주소 복사"
                  >
                    {copiedKey === l.url ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="sm:col-span-5 flex flex-col items-center justify-center p-3 rounded-lg bg-white">
            <div dangerouslySetInnerHTML={{ __html: qrSvg }} />
            <span className="text-[10px] text-slate-600 mt-1 mono">모바일 원격 스캔</span>
          </div>
        </div>

        {/* VS Code MCP Config */}
        <div className="space-y-1.5 text-xs border-t border-slate-800 pt-3">
          <div className="flex items-center justify-between">
            <span className="font-semibold flex items-center gap-1.5 text-slate-300">
              <Terminal className="w-3.5 h-3.5 text-emerald-400" /> VS Code / Cursor / Cline MCP 설정 (`.vscode/mcp.json`)
            </span>
            <button
              onClick={() => void copyText('mcp', mcpSnippet)}
              className="flex items-center gap-1 px-2 py-1 rounded border border-slate-700 hover:border-sky-500 text-slate-300"
            >
              {copiedKey === 'mcp' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              복사
            </button>
          </div>
          <pre className="p-2.5 rounded bg-slate-950 border border-slate-800 mono text-[11px] text-emerald-300 overflow-x-auto">
            {mcpSnippet}
          </pre>
        </div>
      </div>
    </div>
  );
};
