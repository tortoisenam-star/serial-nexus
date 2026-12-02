# Serial Nexus — Session Handoff Document

> **Purpose**: This document preserves the full context, design decisions, architecture map, and setup instructions from the development session so work can resume seamlessly on a new or freshly formatted PC.

## Quick Resume Prompt (for New PC / New Conversation)

After cloning this repository on the new PC and opening it in Antigravity / VS Code, paste this to resume immediately:

> "`HANDOFF.md`를 읽고 현재 프로젝트 상태와 설계 원칙을 파악해줘. 다른 데스크탑에서 올린 커밋이나 브랜치가 있는지 `git fetch`로 먼저 확인하고 이어서 작업하자."

---

## 1. Repository & Release State

- **GitHub Repository**: `https://github.com/tortoisenam-star/serial-nexus` (`git@github.com:tortoisenam-star/serial-nexus.git`)
- **Primary Branch**: `main`
- **Completed Milestones**:
  1. `655ab86` (`v1.0.0`): Initial release — Multi-UART COM poller/sniffer/HIL slave workbench, 5 built-in protocols, dual-track YAML/TS hot-reload plugins, `node:sqlite` recording/re-parse, LAN web UI (`0.0.0.0:4580`), 29 MCP tools (Streamable HTTP `/mcp` + `stdio-bridge.ts`), Windows `setup.bat`/`start.bat`, GitHub Actions Windows CI/Release, and full Korean `docs/01..05`.
  2. `6d0021c`: Visual & interaction redesign following **Apple Instruments / Emil Kowalski** design-engineering principles (precision dark/light themes, `Primitives.tsx` `SegmentedControl`/`Switch`/`BrandMark`, tactile `:active scale(0.97)`, `--ease-out` transitions, optical typography).
  3. `12120b1`: **Hybrid Protocol Reverse-Engineering & Visual Multi-Variant Builder Suite**:
     - Multi-Variant declarative YAML (`variants` array matching by `CMD`/offset/mask/length) + bitfields + modified checksums (`invert`, `xorOut`, `addOffset`, `littleEndian`, `crc16_custom`).
     - `ReverseEngineerEngine.ts`: auto-clustering, byte entropy/role heatmap, Baseline Snapshot Diff (`XOR`/`Δ`), brute-force + algebraic checksum solver, C `#define`/packed `struct`/bitfield/`tx_buf[]` extractor, and Markdown (`.md`) / Excel UTF-8 BOM CSV spec exporter.
     - Web Protocol Studio upgraded to 4 modes (`비주얼 빌더 (Byte Slicer)` with `setPointerCapture` 1:1 drag slicing, `리버스 엔지니어링 랩`, `YAML / TS 코드`, `SQLite 녹화 · 리플레이`).
     - 3 new MCP tools (`reverse_engineer_packets`, `extract_c_protocol_hints`, `generate_protocol_spec_doc`, bringing total to **32 MCP tools**) + AI skill `.agent/skills/reverse-engineer-protocol/SKILL.md`.
- **Latest Verified Checks** (at commit `12120b1`):
  - `npm run build` (`@serial-nexus/shared`, `@serial-nexus/web`, `@serial-nexus/server`): **0 errors**
  - `npm test` (Vitest): **3 test files, 16/16 tests passed (3.42s)**
    - `packages/server/src/__tests__/protocol-engine.test.ts` (8/8)
    - `packages/server/src/__tests__/reverse-engineer.test.ts` (5/5)
    - `packages/server/src/__tests__/sessions-storage-mcp.test.ts` (3/3)

---

## 2. Core Design Decisions & Guardrails

Preserve these decisions in future changes unless explicitly revised:

1. **Windows Zero-Friction Runtime**:
   - Uses Node.js 22 LTS built-in `node:sqlite` (`DatabaseSync`) — avoid native SQLite C++ addons (`better-sqlite3`) so clean Windows PCs need no Visual Studio Build Tools.
   - `setup.bat` installs portable Node.js v22 LTS into `%USERPROFILE%\.local\nodejs` if `node` is not installed.
   - In Windows PowerShell with `Restricted` ExecutionPolicy, invoke `& npm.cmd ...` instead of `npm` (and ensure `%USERPROFILE%\.local\nodejs` is on `PATH`).
2. **UI Design Craft (Apple Instruments + Emil Kowalski)**:
   - Keep design tokens in `packages/web/src/index.css` and shared controls in `packages/web/src/components/ui/Primitives.tsx`.
   - Maintain crisp surface hierarchy, `--ease-out: cubic-bezier(0.23, 1, 0.32, 1)`, `:active scale(0.97)`, `setPointerCapture` for 1:1 drag interactions, `@media (hover: hover) and (pointer: fine)`, and `prefers-reduced-motion`. Never use `scale(0)` or `transition: all`.
3. **Binary Protocol Framing Best Practice**:
   - Prefer `header-length` framing over `delimiter` for binary sensor protocols (e.g., `76.8°C = 0x0300` can collide with `0x03` ETX).
4. **Workspace Hygiene**:
   - Runtime files under `workspace/data/` (`active-workspace.snx.json`, SQLite DBs) should remain untracked/clean before commits.

---

## 3. Codebase Map

| Area | Key Files |
| :--- | :--- |
| **Shared SDK & Binary Utils** | `packages/shared/src/types.ts`, `packages/shared/src/binary-utils.ts`, `packages/shared/src/define-protocol.ts` |
| **Serial & Virtual Bench** | `packages/server/src/serial/HardwareSerialTransport.ts`, `packages/server/src/serial/VirtualEmbeddedBench.ts`, `packages/server/src/serial/TransportManager.ts` |
| **Protocol & RE Engine** | `packages/server/src/protocols/StreamFramer.ts`, `packages/server/src/protocols/DeclarativeProtocolCompiler.ts`, `packages/server/src/protocols/ReverseEngineerEngine.ts`, `packages/server/src/protocols/PluginRegistry.ts` |
| **Sessions, HIL & Storage** | `packages/server/src/sessions/SerialSession.ts`, `packages/server/src/sessions/SessionManager.ts`, `packages/server/src/sessions/SequenceRunner.ts`, `packages/server/src/storage/StorageEngine.ts` |
| **HTTP / WS & MCP Server** | `packages/server/src/api/createHttpApp.ts`, `packages/server/src/mcp/createMcpServer.ts`, `packages/server/src/mcp/stdio-bridge.ts` |
| **Web Workbench UI** | `packages/web/src/App.tsx`, `packages/web/src/api/client.ts`, `packages/web/src/components/ui/Primitives.tsx`, `packages/web/src/components/views/ProtocolStudioView.tsx`, `VisualBuilderPanel.tsx`, `ReverseEngineeringLabPanel.tsx` |
| **Plugins & AI Skills** | `workspace/plugins/stx-sensor-yaml.yaml`, `workspace/plugins/multi-variant-hvac.yaml`, `workspace/plugins/custom-bms-example.protocol.ts`, `.agent/skills/reverse-engineer-protocol/SKILL.md` |
| **Docs** | `README.md`, `docs/01-getting-started.md` ~ `docs/05-vscode-ai-mcp-guide.md`, `docs/images/01..09-*.png` |

---

## 4. Fresh PC Recovery Checklist (After Formatting)

1. Install Git (and configure SSH key or GitHub login for `tortoisenam-star/serial-nexus`).
2. Clone the repo:
   ```bat
   git clone https://github.com/tortoisenam-star/serial-nexus.git
   cd serial-nexus
   ```
3. Run one-click setup & launch:
   ```bat
   setup.bat
   start.bat
   ```
   - Opens `http://localhost:4580` with the 3-channel virtual bench (`UART1`, `UART2`, `UART3`) ready immediately.
4. Open the folder in VS Code / Antigravity to enable `.vscode/mcp.json` (32 MCP tools) and `.agent/skills/reverse-engineer-protocol/SKILL.md`.

---

## 5. Pending / Follow-Up Notes

- The user noted that additional updates were made on **another desktop** that had not yet been pushed to `origin` as of 2026-12-02 (`origin/main` was at `12120b1`). Check that other desktop and push/merge its commits once available.
