# Serial Nexus

**임베디드 멀티-UART 시리얼(COM) 폴링 · 버스 스니핑 · HIL 슬레이브 에뮬레이션 · 확장형 프로토콜 워크벤치 · 원격 웹 모니터링 & VS Code AI 에이전트(MCP) 플랫폼**

[![Windows CI & Release](https://github.com/tortoisenam-star/serial-nexus/actions/workflows/ci.yml/badge.svg)](https://github.com/tortoisenam-star/serial-nexus/actions/workflows/ci.yml)
![Platform](https://img.shields.io/badge/Platform-Windows%20x64-0078D6)
![Runtime](https://img.shields.io/badge/Node.js-22%20LTS-339933)
![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6)
![MCP](https://img.shields.io/badge/VS%20Code-MCP%20Ready-8B5CF6)

**Serial Nexus**는 임베디드 SW 엔지니어가 여러 개의 UART/RS-485/RS-232 채널을 통해 외부 디바이스(인버터·센서·밸브·디버그 콘솔 등)와 통신하는 시스템을 개발·디버깅할 때, `Modbus Poll` 같은 능동 폴링은 물론 **버스 감청(Passive Sniffing)**, **외부 보드 대역 모사(Slave HIL) & 결함 주입**, **이종 프로토콜 간 시간축 통합 분석**, **원격 브라우저 모니터링**, **VS Code AI 에이전트 제어**까지 한 번에 수행할 수 있도록 설계된 고확장성 플랫폼입니다.

![Serial Nexus 통합 모니터링 화면](docs/images/01-unified-packets.png)

---

## 주요 기능 한눈에 보기

- **멀티 COM 포트 개별 탭 & 단일 창 통합 모니터링**
  - 포트별 독립 탭(`UART1`, `UART2`, `UART3`...)과 모든 포트를 단일 시간축에 합쳐 보여주는 **`[통합 모니터링]`**, 한 화면에 여러 포트/뷰를 나란히 띄우는 **`2분할 / 4분할 그리드`** 지원
  - 패킷 좌측 **`T0` 핀**을 누르면 서로 다른 COM 포트 간 시간차(`Cross-Port Δt`)를 실시간 계산
- **Modbus Poll 급 워치 테이블 & 실무 편의 기능**
  - 한 포트 내 **다중 Poll 블록(Multi-Poll Groups)** 순차 반이중 스케줄링
  - `0x0000` (0-based Hex) ↔ `0 Dec` ↔ `40001 PLC` 주소 표기 즉시 전환
  - `Uint16` / `Int16` / `Uint32` / `Int32` / `Float32` 4종 워드/바이트 엔디안(`AB_CD`, `CD_AB`, `BA_DC`, `DC_BA`), **16비트 레지스터 개별 비트(`B0..B15`) 펼침**, 셀 즉시 Write, CSV/JSON 레지스터 맵 입출력
- **임베디드 멀티-UART 동작성 디버깅 특화 기능**
  - **Passive Sniffer 자동 요청/응답 분리**: 송신 없이 버스 감청만 해도 Master 요청과 Slave 응답을 자동 매칭해 레지스터 주소·응답 지연(`Turnaround ms`) 추출
  - **Slave HIL 에뮬레이터 & 결함 주입**: `Sine`/`Ramp`/`Toggle` 파형 생성 + `다음 N회 무응답(Timeout)`·`CRC 고의 오염`·`응답 지연` 주입으로 MCU 페일세이프 검증
  - **펌웨어 `printf` 디버그 로그 연동**: `[STATE]`/`[ERR]` 자동 북마크 및 `key=value` 변수를 추출해 바이너리 센서/모드버스 값과 **하나의 Canvas 차트**에서 동시 비교
  - **크로스포트 시퀀스 검증기**: `송신 → 대기 → 타 포트 레지스터/패킷 판정(Pass/Fail)` 자동화
- **투트랙(2-Track) 확장 프로토콜 파서 & 하이브리드 역공학 워크벤치**
  - 코드 없이 작성하는 **선언형 YAML/JSON 스키마** (`variants` 기반 **동일 포트 다중 프레임 분기**, 비트필드, **변형 체크섬 `~invert`/`^xorOut`/`+addOffset`/`crc16_custom`**) + **TypeScript(`.protocol.ts`) 핫리로드 플러그인**
  - **웹 비주얼 빌더 (`Byte Slicer`)**: 마우스 드래그로 Hex 바이트 구간을 슬라이싱해 필드·비트마스크를 생성하고 YAML과 양방향 동기화
  - **리버스 엔지니어링 랩 & C 펌웨어 추출기**: 미확인 패킷 자동 클러스터링·엔트로피 히트맵·체크섬 솔버·**Baseline 스냅샷 비교(`XOR`/`Δ`)**·C `struct`/`tx_buf[]` 스니펫 자동 변환 및 **Markdown(`.md`)/Excel CSV 명세서 원클릭 내보내기**
  - 기본 내장 5종: `Modbus RTU`, `Modbus ASCII`, `STX/ETX Binary`, `Line ASCII & FW Log`, `Raw Silence-Gap`
  - **웹 프로토콜 스튜디오**에서 실시간 패킷을 불러와 즉시 파싱 테스트 후 저장·핫리로드 및 **SQLite 녹화본 사후 재파싱(`Re-parse`)**

![리버스 엔지니어링 랩 & C 펌웨어 추출기](docs/images/09-reverse-engineering-lab.png)
- **원격 웹 모니터링 & VS Code AI 에이전트(MCP) 전권 연동**
  - `0.0.0.0:4580` 바인딩으로 동일 네트워크/VPN 내 PC·태블릿·모바일에서 **로그인 없이 즉시 접속** (접속 IP 및 SVG QR 코드 제공)
  - **32종 MCP 도구** 내장(Streamable HTTP `/mcp` + `stdio` 브릿지) 및 AI 스킬(`.agent/skills/reverse-engineer-protocol/SKILL.md`): AI 에이전트가 포트 제어, 패킷 역공학/C 구조체 추출, 파서 생성/검증/핫리로드, 명세서 생성, 다중 포트 인과관계 분석까지 자율 수행

---

## 시스템 아키텍처

```mermaid
flowchart TB
    subgraph HW["Windows Serial & Virtual Bench"]
        COM["물리 COM 포트 (RS-232 / RS-485 / USB-UART)"]
        SIM["내장 3채널 연동 가상 벤치 (SIM://UART1, UART2, UART3, LOOPBACK)"]
    end

    subgraph CORE["Serial Nexus Core Server (Node.js 22 LTS, 0.0.0.0:4580)"]
        TM["Transport Manager (serialport + VirtualEmbeddedBench)"]
        SM["Multi-Session & HIL Engine (Poller Queue / Sniffer / Slave & Faults)"]
        FR["Stream Framer (Silence Gap / Modbus RTU / Delimiter / Header-Length)"]
        PE["Dual-Track Protocol Engine (YAML Schema + Hot-Reload TS/JS)"]
        ST["Storage & Replay Engine (RingBuffer + node:sqlite WAL + Re-parse)"]
        API["Express REST + 50ms Batched WebSocket Hub"]
        MCP["Full-Control MCP Server (Streamable HTTP /mcp + stdio-bridge)"]
    end

    subgraph CLIENTS["Clients"]
        WEB["로컬/원격 웹 워크벤치 (통합 뷰 / 개별 탭 / 2·4분할)"]
        VSCODE["VS Code AI Agents (Copilot / Cline / Cursor / Antigravity)"]
    end

    COM <--> TM
    SIM <--> TM
    TM <--> SM
    SM <--> FR
    FR <--> PE
    PE <--> ST
    SM <--> API
    ST <--> API
    SM <--> MCP
    PE <--> MCP
    ST <--> MCP
    API <--> WEB
    MCP <--> VSCODE
```

---

## 30초 빠른 시작 (Windows)

> Node.js가 설치되어 있지 않은 클린 Windows PC에서도 `setup.bat`이 자동으로 포터블 Node.js v22 LTS를 사용자 경로(`%USERPROFILE%\.local\nodejs`)에 구성합니다. (관리자 권한 / C++ 빌드 도구 불필요)

```bat
git clone https://github.com/tortoisenam-star/serial-nexus.git
cd serial-nexus
setup.bat
start.bat
```

실행하면 서버가 `http://localhost:4580`으로 시작되며 기본 브라우저가 자동으로 열립니다.
하드웨어 장비 없이도 기본 내장된 **3채널 연동 가상 임베디드 벤치(`UART1 · Inverter Bus`, `UART2 · STX Sensor`, `UART3 · FW Debug`)**가 즉시 동작하므로 바로 모든 기능을 체험할 수 있습니다.

---

## 상세 문서 및 사용 가이드 (`docs/`)

기능별 세부 사용법, 배선/HIL 테스트 시나리오, 커스텀 프로토콜 문법, AI 에이전트 활용 레시피는 아래 문서를 참고하세요.

| 문서 | 다루는 내용 |
| :--- | :--- |
| **[01. 설치, 실행 및 물리 COM / 원격 웹 연결](docs/01-getting-started.md)** | 클린 PC 설치(`setup.bat`), 물리 COM 포트·커스텀 보드레이트·`RTS`/`DTR`·자동 재연결, 가상 `SIM://` 포트 6종, 사내망/모바일 원격 웹 접속 |
| **[02. 웹 엔지니어링 워크벤치 상세 매뉴얼](docs/02-workbench-user-guide.md)** | 통합 뷰 & 2/4분할 레이아웃, 워치 테이블(16비트 펼침·Write·CSV 맵), 패킷 인스펙터(`T0` 스톱워치·양방향 바이트 하이라이터), 트렌드 차트, SQLite 녹화·리플레이 |
| **[03. 임베디드 멀티-UART 동작성 테스트 & HIL 가이드](docs/03-embedded-hil-and-debugging.md)** | 버스 감청 vs 대역 모사(HIL), `Sine`/`Ramp` 파형 생성, 타임아웃/CRC 결함 주입, FW `printf` 로그 변수 추출, 크로스포트 시퀀스 자동 검증기 |
| **[04. 커스텀 프로토콜 파서 · 역공학 가이드](docs/04-custom-protocol-guide.md)** | 프레이밍 전략, Multi-Variant YAML & 변형 체크섬(`~invert`/`^xorOut`/`crc16_custom`), 비주얼 바이트 슬라이서, C 구조체 추출 · Baseline Diff · Markdown/CSV 명세 내보내기 |
| **[05. VS Code AI 에이전트 연동 & MCP 활용 가이드](docs/05-vscode-ai-mcp-guide.md)** | VS Code/Cursor/Cline/Antigravity 연결 설정, 32종 MCP 도구 레퍼런스, C 헤더 + 라이브 캡처 기반 프로토콜 역공학 스킬 워크플로우 |

---

## 프로젝트 구조 & 주요 스크립트

```text
serial-nexus/
├── packages/
│   ├── shared/              # 공통 타입, 10종 체크섬, 4종 엔디안 유틸, defineProtocol SDK
│   ├── server/              # Node.js 22 시리얼 엔진, 프레이머, 플러그인, SQLite, REST/WS, MCP 서버
│   └── web/                 # React 19 + Vite + Tailwind v4 통합 웹 워크벤치 UI
├── workspace/
│   ├── plugins/             # 사용자 정의 프로토콜 (.yaml, .json, .protocol.ts) 핫리로드 폴더
│   ├── profiles/            # 저장된 작업 환경 프로필 (.snx.json)
│   └── data/                # SQLite 녹화 DB 및 자동 저장 워크스페이스 상태
├── docs/                    # 상세 사용 가이드 및 스크린샷
├── .vscode/mcp.json         # VS Code 워크스페이스 MCP 자동 연결 설정
├── setup.bat / setup.ps1    # Windows 원클릭 런타임·의존성 설치 및 빌드
└── start.bat / start.ps1    # 원클릭 서버 실행 및 브라우저 오픈
```

| 명령어 | 설명 |
| :--- | :--- |
| `npm run build` | `@serial-nexus/shared`, `@serial-nexus/web`, `@serial-nexus/server` 전체 빌드 및 타입 검사 |
| `npm start` | 프로덕션 서버 기동 (`0.0.0.0:4580`) |
| `npm run dev` | `tsx watch` 기반 서버 개발 모드 실행 |
| `npm test` | Vitest 단위·프레이밍·멀티-UART 시퀀스·SQLite 재파싱·MCP E2E 테스트 전체 실행 |
