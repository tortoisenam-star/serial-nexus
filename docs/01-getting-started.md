# 01. 설치, 실행 및 물리 COM / 원격 웹 연결 가이드

## 1. 시스템 요구사항 및 설치

- **OS**: Windows 10 / 11 (x64)
- **런타임**: Node.js 22 LTS (내장 `node:sqlite` 및 프리빌드 N-API `serialport` 사용)
- **추가 컴파일러 불필요**: Visual Studio C++ Build Tools나 Python 설치 없이 동작합니다.

### 1-1. 자동 설치 (`setup.bat`)
저장소를 내려받은 폴더에서 `setup.bat`을 실행하면:
1. PC에 Node.js가 없으면 `%USERPROFILE%\.local\nodejs`에 공식 포터블 **Node.js v22.14.0 LTS**를 자동 다운로드·압축 해제합니다.
2. `npm install`로 모노레포 패키지를 설치합니다.
3. `npm run build`로 공통 SDK와 React 웹 UI 정적 번들을 빌드합니다.

PowerShell 사용 시에는 `.\setup.ps1`을 실행할 수 있습니다. (단, PowerShell 실행 정책이 제한된 시스템에서는 `setup.bat` / `start.bat` 실행이 가장 확실합니다.)

### 1-2. 서버 실행 (`start.bat`)
```bat
start.bat
```
- 기본 포트 `4580`으로 HTTP + WebSocket + MCP 서버가 `0.0.0.0:4580`에 바인딩되며, 2초 후 기본 브라우저(`http://localhost:4580`)가 열립니다.
- 포트를 바꾸거나 브라우저 자동 실행을 끄려면:
```bat
set PORT=8080
start.bat --no-browser
```

---

## 2. 물리 COM 포트 연결 및 하드웨어 제어

상단 탭의 **`+ 포트 추가`** 버튼을 누르거나 기존 포트를 선택하면 Windows 장치 관리자에 인식된 모든 물리 COM 포트(FTDI, CH340, CP210x, ST-Link VCP, USB-RS485 컨버터 등)가 제조사/FriendlyName과 함께 표시됩니다.

### 지원 통신 옵션
- **보드레이트(Baudrate)**: 표준 속도(`9600` ~ `921600`, `1000000`) 선택 외에도 숫자 입력란에 **`250000`, `460800`, `2000000` 등 임의의 커스텀 보드레이트**를 직접 입력해 `Enter`로 즉시 적용할 수 있습니다.
- **프레임 형식**: `DataBits (5/6/7/8)`, `StopBits (1/1.5/2)`, `Parity (None/Even/Odd/Mark/Space)`, `RTS/CTS` 흐름 제어 지원
- **하드웨어 신호선(`RTS` / `DTR`) 및 상태 LED**:
  - 단일 포트 상단 툴바에서 `RTS`, `DTR` 버튼을 클릭해 MCU 리셋/부트로드 핀이나 RS-485 방향 제어 라인을 수동 토글할 수 있습니다.
  - `CTS`, `DSR` 입력 신호 상태를 실시간으로 모니터링합니다.
- **USB 탈착 자동 재연결 (`Auto-Reconnect`)**:
  - 타겟 보드 전원을 내리거나 USB-Serial 케이블이 잠깐 뽑혀 포트가 사라져도, 다시 인식되면 기존 보드레이트·프로토콜·폴링 설정을 그대로 유지한 채 자동으로 포트를 다시 엽니다.

---

## 3. 내장 가상 임베디드 포트 (`SIM://`)

장비를 물리지 않은 상태에서도 프로토콜 파서, 통합 타임라인, 차트, HIL 테스트를 바로 연습할 수 있도록 6개의 가상 포트를 제공합니다.

| 가상 포트 경로 | 역할 및 특징 |
| :--- | :--- |
| `SIM://UART1-MODBUS-INV` | 인버터(Slave #1) & EEV 밸브(Slave #2) Modbus RTU 버스. Write 시 목표 주파수와 실제 주파수 추종이 물리적으로 반영됨 |
| `SIM://UART2-STX-SENSOR` | `0x02 [ADDR][CMD][LEN][토출온도*10][고압*10][플래그][모드][XOR8] 0x03` 바이너리 센서 보드 (`CMD=0x01`로 과열 온도 강제 주입 가능) |
| `SIM://UART3-FW-LOG` | UART1·UART2와 연동된 메인 MCU `printf` 디버그 로그 (`disch_temp >= 90.0°C` 시 자동으로 `[STATE] ... OVERHEAT_DERATE` 천이 및 인버터 감속 제어) |
| `SIM://ASCII-DEVICE` | `AT`, `PING`, `SET TEMP=...`, `RESET TEMP` 명령에 응답하는 CR/LF ASCII 장치 |
| `SIM://LOOPBACK-A` | `LOOPBACK-B`와 크로스 직결된 가상 포트 (`A`에서 송신하면 `B`에서 수신) |
| `SIM://LOOPBACK-B` | `LOOPBACK-A`와 크로스 직결된 가상 포트 (`Active Poller ↔ Slave HIL` 양방향 시험용) |

---

## 4. 원격 웹 브라우저 접속 (LAN / VPN / 태블릿·모바일)

현장 장비 옆 PC에 Serial Nexus를 띄워두고, 사무실 자리의 노트북이나 태블릿에서 원격으로 실시간 모니터링·제어할 수 있습니다.

![원격 웹 접속 및 VS Code MCP 모달](images/07-remote-mcp-modal.png)

1. 상단 우측의 **`원격 웹 / AI MCP`** 버튼을 클릭합니다.
2. 현재 PC의 모든 활성 네트워크 인터페이스(유선 이더넷, Wi-Fi, Tailscale/사내 VPN 등)의 접속 URL(`http://<IP>:4580`)이 자동으로 나열됩니다.
3. 모바일/태블릿에서는 우측 **QR 코드**를 스캔하면 별도 로그인이나 토큰 입력 없이 동일한 워크벤치 화면으로 즉시 연결됩니다.

> **참고 (Windows 방화벽)**: 다른 PC에서 `http://<PC_IP>:4580` 접속이 막힐 경우 Windows 방화벽 인바운드 규칙에서 TCP `4580` 포트(또는 Node.js 실행 허용)를 열어주세요.
