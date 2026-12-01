# 03. 임베디드 멀티-UART 동작성 테스트 & HIL 실전 가이드

임베디드 시스템에서 PC 시리얼 툴은 단순히 바이트만 보는 도구에 그치지 않고, **여러 UART 채널 간의 인과관계 추적**, **외부 디바이스 대역 모사(HIL)**, **결함 주입(Fault Injection)**, **자동화 동작성 판정**까지 수행해야 합니다.

---

## 1. 현장 결선 및 3대 운용 모드

| 모드 | 언제 사용하나요? | 엔진 동작 |
| :--- | :--- | :--- |
| **`Active Poller`** | PC가 마스터가 되어 슬레이브 보드(인버터·센서 등)를 직접 폴링/제어할 때 | 다중 Poll 블록과 수동/매크로 TX를 반이중 큐(`TxTransactionQueue`)로 직렬화하여 충돌 없이 송수신 |
| **`Passive Sniffer`** | 메인 MCU와 외부 디바이스 사이의 RS-485/UART 라인을 컨버터로 중간 감청할 때 | PC는 송신하지 않고 수신만 수행. Modbus RTU 등의 경우 Master 요청과 Slave 응답을 구조적·문맥적으로 자동 분리하여 시작 주소 매핑 및 응답 시간(`Turnaround ms`) 계측 |
| **`Slave HIL`** | 실제 외부 디바이스(센서·인버터·서브보드) 대신 PC를 물려 MCU 펌웨어를 시험할 때 | 수신된 요청에 자동 응답하며 파형 생성 및 통신 결함(무응답·CRC 오류·지연) 주입 지원 |

---

## 2. Slave HIL 에뮬레이터 & 결함 주입 (`Fault Injection`)

`폴러 · HIL · 시퀀스` → **`Slave HIL 에뮬레이터 & 결함 주입`** 탭에서 외부 장비의 정상·이상 상태를 자유롭게 시뮬레이션할 수 있습니다.

1. **동적 파형 생성기 (`Sine` / `Ramp` / `Toggle`)**:
   - 특정 레지스터 주소에 `Sine`, `Ramp`, `Toggle` 파형 생성기를 붙이면 슬레이브 응답값이 지정 주기(`ms`)에 맞춰 `min`~`max` 사이에서 자동으로 변동합니다.
   - 예: 온도 레지스터를 `Ramp(600 → 1050)`로 서서히 올려 MCU가 과열 보호(`OVERHEAT_DERATE`)에 정확히 진입하는지 검증
2. **결함 주입 (`Fault Injection`)**:
   - **`다음 3회 무응답(Timeout) 주입`**: MCU가 슬레이브 무응답 시 재시도 횟수와 통신 타임아웃 알람(예: `E_COMM_TIMEOUT`)을 정상 띄우는지 검증
   - **`CRC 고의 오염`**: 슬레이브 응답의 마지막 CRC 바이트를 반전시켜 MCU 수신단이 손상된 프레임을 폐기하고 잘못된 값을 반영하지 않는지 검증
   - **`인위적 응답 지연 (ms)`**: 슬레이브 응답을 늦춰 MCU의 RS-485 반이중 DE/RE 전환 타이밍 및 타임아웃 마진 검증

---

## 3. 펌웨어 `printf` 디버그 로그 연동

메인 MCU의 디버그 UART를 `Line ASCII & FW Log` (`line-ascii`) 프로토콜로 연결하면 두 가지 강력한 디버깅 기능이 자동으로 활성화됩니다.

- **`[STATE]` / `[ERR]` 자동 북마크**: 로그 문자열에 `[STATE]`, `[ERR]`, `[ERROR]`, `[FAULT]`가 포함되면 자동으로 타임라인 북마크와 상단 알림 배너가 생성됩니다.
- **`key=value` 실시간 변수 추출**: 예를 들어 펌웨어가 아래와 같이 출력하면:
  ```text
  [CTRL] state=NORMAL target_hz=60.0 actual_hz=58.5 disch_temp=76.4
  ```
  `target_hz`, `actual_hz`, `disch_temp`, `state`가 자동으로 워치 테이블에 등록되며, **바이너리 통신 채널의 센서/인버터 데이터와 동일한 트렌드 차트에 겹쳐서** 제어 알고리즘의 응답성을 검증할 수 있습니다.

---

## 4. 크로스포트 동작성 시퀀스 검증기 (`SequenceRunner`)

`폴러 · HIL · 시퀀스` → **`멀티포트 동작성 시퀀스 검증기`**에서 여러 COM 포트를 넘나드는 동작성 테스트 시나리오를 JSON으로 정의해 실행하고 **Pass / Fail 및 단계별 소요 시간(ms)**을 자동으로 판정할 수 있습니다.

![멀티포트 동작성 시퀀스 검증기 실행 결과](images/05-sequence-runner.png)

### 지원 스텝 타입 전체 레퍼런스

| `type` | 주요 필드 | 동작 설명 |
| :--- | :--- | :--- |
| `tx_hex` | `sessionId`, `hex`, `appendChecksum?` | 지정 포트에 Raw Hex(및 선택적 체크섬) 송신 |
| `modbus_write` | `sessionId`, `slaveId`, `address`, `value`, `isCoil?` | Modbus Write (FC06 또는 FC05) 전송 및 Ack 확인 |
| `modbus_read` | `sessionId`, `slaveId`, `functionCode?`, `startAddress`, `quantity` | Modbus Read 요청 전송 및 유효 응답 확인 |
| `set_slave_register` | `sessionId`, `address`, `value` | Slave HIL 에뮬레이터의 내부 레지스터 값 즉시 변경 |
| `wait_ms` | `ms` | 지정 밀리초 대기 |
| `assert_watch` | `sessionId`, `watchKey`, `operator`, `expected`, `timeoutMs?` | 제한 시간 내 워치 값이 조건(`==`, `!=`, `>`, `>=`, `<`, `<=`, `contains`)을 만족하는지 판정 |
| `assert_packet` | `sessionId`, `containsHex?`, `summaryContains?`, `role?`, `withinMs?` | 시퀀스 시작 이후 지정 포트에서 조건에 맞는 패킷이 관측되었는지 판정 |
