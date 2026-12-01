# 05. VS Code AI 에이전트 연동 & MCP 활용 가이드

Serial Nexus는 **MCP(Model Context Protocol)** 서버를 내장하고 있어, VS Code에서 펌웨어 소스코드(`.c`/`.h`)나 프로토콜 사양서를 열어두고 작업하는 AI 에이전트(GitHub Copilot Agent, Cline, Cursor, Claude Code, Antigravity 등)가 **실제 시리얼 포트를 직접 제어·관측·분석·파서 개발**까지 수행할 수 있습니다.

---

## 1. 연결 설정 방법

### 방법 A: VS Code 워크스페이스로 열기 (자동 설정)
이 저장소 루트를 VS Code로 열면 [`.vscode/mcp.json`](../.vscode/mcp.json)이 이미 포함되어 있어 즉시 연결됩니다.
- **Streamable HTTP (`serial-nexus-http`)**: `http://localhost:4580/mcp` (웹 UI가 실행 중일 때 원격/로컬 어디서든 연결 가능)
- **Stdio Bridge (`serial-nexus-stdio`)**: [`stdio-bridge.ts`](../packages/server/src/mcp/stdio-bridge.ts)가 실행 중인 백엔드(`127.0.0.1:4580`)로 중계하며, 서버가 꺼져 있으면 자동으로 백그라운드 서버를 띄워 웹 UI와 **동일한 COM 포트 핸들을 충돌 없이 공유**합니다.

### 방법 B: 다른 프로젝트 워크스페이스나 Cursor/Claude에서 연결하기
펌웨어 레포지토리를 열고 계신 상태에서도 [`mcp-config.example.json`](../mcp-config.example.json)의 HTTP 설정만 복사하면 바로 연결됩니다:
```json
{
  "servers": {
    "serial-nexus": {
      "type": "http",
      "url": "http://localhost:4580/mcp"
    }
  }
}
```
*(웹 UI 상단 **`원격 웹 / AI MCP`** 버튼을 누르면 현재 PC IP 기준 설정 JSON을 원클릭으로 복사할 수 있습니다.)*

---

## 2. 제공 MCP 도구 전체 목록 (32종)

### ① 포트 및 세션 제어 (8종)
- `list_ports` : Windows 물리 COM 포트 및 가상 `SIM://` 포트 목록 조회
- `list_sessions` : 현재 열린 세션, 모드, 프로토콜, 통계 조회
- `create_session` : 새 COM 포트 세션 생성 및 즉시 오픈
- `open_port` / `close_port` / `delete_session` : 포트 열기/닫기/세션 삭제
- `configure_session` : 보드레이트, 패리티, 동작 모드(`poller`/`sniffer`/`slave`), 프로토콜 변경
- `set_modem_signals` : `RTS`/`DTR` 핀 제어 및 `CTS`/`DSR`/`DCD` 신호 읽기

### ② 능동 송신 · 폴링 · Slave HIL 제어 (7종)
- `send_packet` : Hex/ASCII 송신 (자동 체크섬 부착 및 응답 대기 지원)
- `modbus_read` / `modbus_write` : Modbus FC 1/2/3/4 읽기 및 FC 5/6/16 쓰기
- `upsert_poll_block` / `delete_poll_block` : 주기적 Poll 블록 추가·수정·삭제
- `configure_slave_responder` : Slave HIL 레지스터 뱅크·응답 지연·활성화 설정
- `inject_slave_fault` : 무응답(`dropNextCount`, `dropRatePercent`) 및 `corruptCrc` 결함 주입

### ③ 실시간 관측 & 로그 정밀 검색 (5종)
- `get_watch_snapshot` : 현재 모든 레지스터/필드의 공학값·Raw값·Min/Max 스냅샷 조회
- `query_packets` : 메모리 링버퍼 또는 SQLite 녹화본 조건 검색(오류만, 북마크만, Hex, 텍스트)
- `inspect_packet_bytes` : 임의의 Hex 바이트를 지정 프로토콜로 디코딩해 `ByteSpan` 확인
- `get_bookmarks` : 자동/수동 북마크된 이상 징후 및 상태 천이 패킷 조회
- `get_session_metrics` : TX/RX 카운트, 평균/최대 RTT, CRC 에러, 타임아웃 통계 조회

### ④ 프로토콜 역공학 & 핫리로드 (6종)
- `list_protocols` / `get_protocol_plugin` : 내장·커스텀 프로토콜 목록 및 소스 조회
- `test_protocol_parser` : 후보 YAML/JSON/TS 파서를 샘플 Hex 또는 실시간 캡처 패킷으로 드라이런 검증
- `save_protocol_plugin` : `workspace/plugins/`에 저장하고 전 세션 즉시 핫리로드
- `import_register_map` : 세션에 레지스터 맵 일괄 적용
- `reparse_recording` : 저장된 SQLite 녹화본을 새 파서로 사후 재파싱

### ⑤ 임베디드 멀티-UART 특화 AI 도구 (3종)
- **`apply_device_profile`**: C 구조체/사양서를 보고 파서 플러그인 + 레지스터 맵 + Poll 블록 + 매크로를 한 번에 세팅
- **`analyze_multi_port_window`**: 특정 시점이나 북마크 전후의 모든 COM 포트 패킷을 병합하고 포트 간 시간차(`Cross-Port Δt`)를 추출해 보드 간 타이밍 버그 원인 진단
- **`run_serial_sequence`**: 다단계 송신 → 대기 → 타 포트 레지스터/패킷 판정(Pass/Fail) HIL 자동 테스트 실행

### ⑥ 하이브리드 프로토콜 역공학 & 문서 자동화 (3종)
- **`reverse_engineer_packets`**: 세션 캡처 또는 Hex 샘플을 `CMD`/길이별 클러스터링, 바이트 엔트로피 히트맵, 변형 체크섬(`~invert`/`^xorOut`/`+addOffset`) 솔빙, `Baseline Diff` 및 Multi-Variant YAML 초안 생성
- **`extract_c_protocol_hints`**: C/C++ `#define`, packed `struct`·비트필드, `tx_buf[]` 패킹 코드를 파싱해 YAML 초안 생성
- **`generate_protocol_spec_doc`**: 검증된 프로토콜을 Markdown(`.md`) 테이블 또는 Excel 호환 UTF-8 BOM CSV 명세서로 자동 생성

*(함께 제공되는 AI 에이전트 워크플로우 스킬: [`.agent/skills/reverse-engineer-protocol/SKILL.md`](../.agent/skills/reverse-engineer-protocol/SKILL.md))*

---

## 3. 실전 AI 프롬프트 활용 레시피

1. **문서 없는 커스텀 프로토콜 역공학 + 명세서 자동 생성**:
   > *"펌웨어의 `uart_tx.c` 패킹 함수에서 `extract_c_protocol_hints`로 구조를 뽑은 뒤, `COM4`에서 50패킷을 `reverse_engineer_packets`로 분석해 변형 체크섬까지 확인하고, `test_protocol_parser`·`save_protocol_plugin` 적용 후 `generate_protocol_spec_doc`으로 Markdown 명세서를 `docs/`에 저장해줘."*
2. **펌웨어 헤더 파일 기반 자동 세팅**:
   > *"지금 열려 있는 `protocol_def.h`의 패킷 구조체와 레지스터 테이블을 읽고, `test_protocol_parser`로 검증한 뒤 `apply_device_profile`로 `COM4` 세션에 파서·레지스터 맵·폴링 블록을 한 번에 등록해줘."*
2. **이종 UART 채널 간 타이밍·무응답 버그 추적**:
   > *"방금 `get_bookmarks`에 잡힌 `OVERHEAT_DERATE` 북마크 시점 전후 2초 동안의 모든 포트 로그를 `analyze_multi_port_window`로 뽑아서, UART2 센서 이상 후 UART1 인버터 감속 명령까지 몇 ms가 걸렸는지 분석해줘."*
3. **자율 동작성 회귀 테스트 실행**:
   > *"`run_serial_sequence`를 호출해서 UART2에 과열 패킷(95°C)을 주입한 뒤 500ms 이내에 UART1 인버터 목표 주파수가 35Hz 이하로 내려가는지 검증하고, 끝나면 정상 온도로 복구해줘."*
