# 04. 커스텀 프로토콜 파서 개발 가이드 (YAML & TypeScript)

사내 전용 바이너리 프로토콜이나 장비별 커스텀 패킷을 추가할 때 Serial Nexus는 **2가지 확장 트랙**을 제공합니다.
`workspace/plugins/` 폴더에 파일을 넣거나 웹 **`프로토콜 스튜디오`**에서 저장하면 **열려 있는 COM 포트를 끊지 않고 즉시 핫리로드**됩니다.

---

## 1. 스트림 프레이밍(`framing`) 전략 선택하기

시리얼 포트는 OS 드라이버 버퍼를 거쳐 바이트가 쪼개지거나 붙어서 들어오므로, 패킷 경계(`framing`) 설정이 가장 중요합니다.

| `mode` | 동작 원리 | 추천 프로토콜 |
| :--- | :--- | :--- |
| `silence-gap` | 바이트 간 무음 간격(`gapMs`) 이상 끊기면 1프레임으로 분리 | 고정 간격 바이너리, 일반 센서 패킷 |
| `modbus-rtu` | 3.5T 무음 간격 + Modbus 프레임 길이/CRC-16 경계 동시 판정 | Modbus RTU |
| `delimiter` | 시작(`startBytes`) / 종료(`endBytes`) 바이트 기준 분리 | 텍스트 프로토콜(`\r\n`), 제어 바이트가 페이로드에 절대 등장하지 않는 프레임 |
| `header-length` | 헤더(`headerBytes`) 탐색 후 길이 필드(`lengthOffset`)만큼 정확히 슬라이싱 | **가장 권장되는 바이너리 프레이밍** (예: 온도 `76.8°C = 0x0300`처럼 페이로드 안에 `0x03`이 우연히 들어가도 프레임이 쪼개지지 않음!) |

---

## 2. Track 1 — 선언형 YAML / JSON 스키마 (코드 작성 불필요)

간단한 고정/길이 기반 바이너리 패킷은 `.yaml`(또는 `.json`) 파일만으로 체크섬 검증, 엔디안, 스케일링, 비트필드, Enum 라벨, `ByteSpan` 하이라이트까지 모두 자동 생성됩니다.

### 전체 YAML 문법 예제 (`workspace/plugins/stx-sensor-yaml.yaml`)

```yaml
id: stx-sensor-yaml
name: STX Sensor (Declarative YAML)
version: 1.0.0
description: 0x02 ADDR CMD LEN [TEMP*10] [PRESS*10] [FLAGS] [MODE] XOR8 0x03
framing:
  mode: header-length
  headerBytes: [2]        # 0x02
  lengthOffset: 3         # LEN 바이트 인덱스
  lengthBytes: 1          # 1 또는 2바이트
  totalLengthOffset: 6    # 전체 길이 = LEN + 6 (STX,ADDR,CMD,LEN,XOR8,ETX)
  maxFrameSize: 256
minLength: 12
checksum:
  algo: xor8              # 지원 목록 아래 표 참고
  startOffset: 1          # 체크섬 계산 시작 바이트
  endOffsetFromEnd: 2     # 뒤에서 2바이트 전까지 계산
  checksumOffsetFromEnd: 2 # 체크섬 바이트 자체의 뒤 기준 오프셋
roleMatch:
  offset: 2
  masterValues: [1, 2]
  slaveValues: [129]      # 0x81
summaryTemplate: "Sensor #{addr} Temp={disch_temp}°C Press={high_press}bar Mode={mode}"
fields:
  - key: addr
    label: Device Address
    offset: 1
    type: uint8
    colorRole: address
    watchable: false
  - key: disch_temp
    label: Discharge Temp
    offset: 4
    type: uint16          # uint8, int8, uint16, int16, uint32, int32, float32, bitfield, hex, ascii
    endian: AB_CD         # AB_CD, CD_AB, BA_DC, DC_BA
    scale: 0.1
    offsetValue: 0
    unit: "°C"
    colorRole: payload
    watchable: true
  - key: overheat_bit
    label: Overheat Bit
    offset: 8
    type: bitfield
    length: 1
    bitOffset: 1
    bitLength: 1
    colorRole: payload
    watchable: true
  - key: mode
    label: Operating Mode
    offset: 9
    type: uint8
    enumMap:
      "1": NORMAL
      "2": OVERHEAT
    colorRole: payload
    watchable: true
```

### 지원 체크섬 알고리즘 및 변형(`checksum.algo` & `modifiers`)
- 기본 알고리즘: `none`, `crc16_modbus`, `crc16_ccitt`, `crc16_xmodem`, `crc16_custom`, `crc8`, `lrc`, `xor8`, `sum8`, `twos_complement_8` (MCU 단골 2의 보수 합), `sum16_be`, `sum16_le`
- 실무 커스텀 변형(`modifiers`):
  ```yaml
  checksum:
    algo: crc16_custom   # xor8 / crc16_ccitt 등에도 동일하게 적용
    startOffset: 2
    endOffsetFromEnd: 1
    checksumOffsetFromEnd: 1
    modifiers:
      invert: true       # 비트 반전 (~CS)
      xorOut: 0xA55A     # 최종 XOR 상수
      addOffset: 1       # 합산 오프셋
      littleEndian: true # 2바이트 체크섬 바이트 오더 강제
      customPoly: 0xA001 # crc16_custom 다항식
      customInit: 0xFFFF # crc16_custom 초기값
  ```

### Multi-Variant 프레임 분기 (`variants`)
하나의 COM 포트 안에 요청(`CMD 0x10`), 센서 응답(`CMD 0x90`), 상태 비트플래그(`CMD 0x91`) 등 구조가 서로 다른 패킷이 섞여 들어올 때는 [`workspace/plugins/multi-variant-hvac.yaml`](../workspace/plugins/multi-variant-hvac.yaml)처럼 `variants` 배열로 각 프레임을 선언합니다:

```yaml
variants:
  - id: sensor-telemetry
    label: Sensor Telemetry (CMD 0x90)
    role: slave_res
    match:
      offset: 2
      equals: 0x90       # offset, equals(단일 또는 배열), mask, exactLength, minLength, maxLength 지원
    fields:
      - { key: supply_temp, label: Supply Temp, offset: 4, type: int16, endian: AB_CD, scale: 0.1, unit: "°C" }
```

---

## 3. Track 2 — TypeScript 핫리로드 플러그인 (`*.protocol.ts`)

가변 TLV 구조, 바이트 스터핑(SLIP/HDLC), 직전 TX 요청(`ctx.lastTxDecoded`)에 따라 응답 해석이 달라지는 프로토콜, 또는 Slave HIL `autoRespond()`까지 직접 구현하려면 `*.protocol.ts`를 사용합니다.

```typescript
import {
  bytesToHex,
  crc16Xmodem,
  defineProtocol,
  readNumericValue,
} from '@serial-nexus/shared';

export default defineProtocol({
  id: 'custom-bms-example',
  name: 'Custom BMS Packet (TS Script)',
  version: '1.0.0',
  framing: {
    mode: 'header-length',
    headerBytes: [0xaa, 0x55],
    lengthOffset: 2,
    lengthBytes: 1,
    totalLengthOffset: 5,
    maxFrameSize: 128,
  },
  decode(raw, ctx) {
    const expectedCrc = crc16Xmodem(raw.subarray(0, raw.length - 2));
    const actualCrc = (raw[raw.length - 2] << 8) | raw[raw.length - 1];
    const crcOk = expectedCrc === actualCrc;
    const packVolt = Number((readNumericValue(raw, 3, 'uint16', 'AB_CD') * 0.01).toFixed(2));
    // ... ByteSpan[] 및 DecodedField[] 반환
    return {
      protocolId: 'custom-bms-example',
      protocolName: 'Custom BMS Packet',
      valid: crcOk,
      checksumValid: crcOk,
      role: 'slave_res',
      summary: `BMS Pack=${packVolt}V`,
      spans: [
        { fieldKey: 'hdr', label: 'Header', startByte: 0, endByte: 2, colorRole: 'header', rawHex: 'AA 55', displayValue: '0xAA55' },
        { fieldKey: 'pack_v', label: 'Pack Voltage', startByte: 3, endByte: 5, colorRole: 'payload', rawHex: bytesToHex(raw.subarray(3, 5)), displayValue: `${packVolt} V` },
      ],
      fields: [
        { key: 'bms:pack_v', label: 'Pack Voltage', rawValue: packVolt, scaledValue: packVolt, unit: 'V', dataType: 'uint16', byteSpan: [3, 5], watchable: true },
      ],
    };
  },
});
```

---

## 4. 웹 비주얼 빌더 (`Byte Slicer`) & 하이브리드 리버스 엔지니어링 랩

문서가 없는 현장 커스텀 프로토콜을 빠르고 정확하게 해독할 수 있도록, 웹 **`프로토콜 스튜디오`**에 두 개의 시각적 도구가 내장되어 있습니다.

### 4.1 비주얼 빌더 (`Byte Slicer`) & 원클릭 명세서 내보내기
![웹 비주얼 빌더 Multi-Variant 바이트 슬라이서](images/06-protocol-studio.png)

1. **마우스 드래그 Hex 바이트 슬라이서**: 샘플 Hex 리본 위에서 마우스를 드래그하면 선택한 바이트 구간이 즉시 새 필드(`uint8`/`uint16`/`uint32`/`hex`)로 추가되며 오른쪽 YAML 정의와 양방향 동기화됩니다.
2. **Multi-Variant & Bitfield 8비트 매트릭스**: `Variant` 탭을 오가며 `match.offset`/`equals`를 편집하고, `bitfield` 선택 시 `b7..b0` 버튼 매트릭스로 비트 마스크를 직관적으로 설정할 수 있습니다.
3. **공식 프로토콜 명세서 내보내기**: 완성한 파서는 상단 **`Markdown (.md)`** 또는 **`Excel CSV`** 버튼으로 한 번에 문서화해 저장소에 보관할 수 있습니다.

### 4.2 리버스 엔지니어링 랩 (`Reverse Engineering Lab`)
![리버스 엔지니어링 랩 클러스터·히트맵·C 구조체 추출기](images/09-reverse-engineering-lab.png)

1. **자동 클러스터링 & 바이트 엔트로피 히트맵**: 수십 건의 미확인 Hex 프레임을 넣으면 `CMD` 바이트·길이별로 Variant를 자동 분류하고, 오프셋별 변화율(`Δ %`)과 추정 역할(`CONST`, `CMD-OR-ID`, `LENGTH`, `PAYLOAD`, `CHECKSUM`)을 색상 히트맵으로 보여줍니다.
2. **표준 + 변형 체크섬 솔버**: 표준 CRC/XOR/LRC/SUM은 물론 `~invert`, 대수적 `^xorOut`, `+addOffset`, 엔디안 반전 후보를 일치율(`%`) 순으로 찾아내 **`빌더에 적용`** 버튼 하나로 적용합니다.
3. **Baseline 스냅샷 비교 (`XOR`/`Δ`)**: 평상시 프레임을 `Baseline`으로 고정하고 스위치/센서 조작 후 프레임을 비교하면 **값이 바뀐 바이트만 노란색으로 강조**해 페이로드 위치를 즉시 특정할 수 있습니다.
4. **C 펌웨어 `struct` / 패킹 스니펫 추출기**: 우측 패널에 펌웨어 `#define`, `struct __attribute__((packed))`, 비트필드, `tx_buf[i] = ...` 코드를 붙여넣으면 초안 YAML로 즉시 변환합니다.

### 4.3 코드 편집기, 핫리로드 & SQLite 사후 재파싱 (`Re-parse`)

1. **`YAML / TS 코드`** → **`실시간 캡처 패킷 불러오기`**를 누르면 방금 수신된 Raw Hex가 테스트 벤치로 들어옵니다.
2. 스키마를 수정하면서 **`테스트 파싱`**으로 `VALID` 및 바이트 구간 분리 결과를 검증한 뒤 **`저장 & 핫리로드`**를 누릅니다.
3. 이미 현장에서 떠둔 과거 로그가 있다면 **`SQLite 녹화 · 리플레이`** 탭에서 새 프로토콜을 선택하고 **`선택 프로토콜로 사후 재파싱`**을 눌러 기존 캡처 데이터를 즉시 새 파서로 재해독할 수 있습니다.
