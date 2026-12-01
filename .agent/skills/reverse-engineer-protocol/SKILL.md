---
name: reverse-engineer-protocol
description: Systematically reverse-engineer undocumented serial protocols by combining firmware C/C++ parsing, live Serial Nexus traffic capture, checksum solver, dry-run validation, and automatic spec export.
---

# Serial Nexus: Custom Protocol Reverse-Engineering Workflow

When the user has an undocumented serial protocol — either with partial C/C++ embedded firmware source code, raw captured hex traffic, or both — follow this exact workflow using the **Serial Nexus MCP Server**.

## 1. Extract Structural Hints from Firmware (If Source Exists)
1. Locate UART transmit/receive handlers (`HAL_UART_Transmit`, `USART`, ring buffers, `struct __attribute__((packed))`, `#define STX_...`, `switch (rx[...])`).
2. Call `extract_c_protocol_hints(code, protocolId, protocolName)` with the relevant struct/packing snippet to obtain a starter YAML schema, bitfields, endianness (`AB_CD` vs `BA_DC`), and checksum hints.

## 2. Capture & Cluster Live Traffic (When Device Is Connected)
1. Call `list_ports` and `open_port` (or reuse an existing active `sessionId`).
2. Call `reverse_engineer_packets(fromSessionId=..., fromSessionLimit=60)` (or pass captured `hexSamples` directly).
3. Inspect the returned `clusters` and `checksumCandidates`:
   - Multiple clusters indicate a **Multi-Variant protocol** (`variants` keyed by `CMD` byte and/or frame length).
   - Check `checksumCandidates[0].confidence` (`1.0` = 100% match across samples) and check `modifiers` (`invert: true`, `xorOut`, `addOffset`, `littleEndian`).
4. To isolate a single physical sensor/flag byte, capture a quiet baseline frame (`baselineHex`), physically trigger one input or switch, capture `currentHex`, and run `reverse_engineer_packets(hexSamples=[...], baselineHex=..., currentHex=...)` to read `baselineDiff`.

## 3. Refine Multi-Variant YAML & Dry-Run Test
1. Merge firmware field names/scales (`0.1`, `bitfield`) with the live clustering/checksum result into a `variants`-based YAML spec.
2. Call `test_protocol_parser(format="yaml", sourceCode=..., fromSessionId=...)` and confirm every cluster decodes with `valid: true` and `checksumValid: true`.

## 4. Hot-Reload Live & Export Engineering Documentation
1. Call `save_protocol_plugin(fileName="<id>.yaml", sourceCode=...)` — all matching open sessions and the web UI update immediately.
2. Optionally call `apply_device_profile` to bind Watch Registers / Macros cleanly.
3. Call `generate_protocol_spec_doc(protocolId="<id>", docFormat="markdown")` (and/or `"csv"`) and save the resulting specification into the repository `docs/` folder so future engineers never have to guess again.
