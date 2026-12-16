# AGENTS.md — Engineering Rules & Repository Conventions

## 1. Build & Environment Constraints
- **Platform:** PlatformIO (`espressif32` `#feature/arduino-upstream`, Arduino framework v4.0).
- **Mandatory `platformio.ini` Settings:**
  - `board_build.filesystem = littlefs`
  - `board_build.partitions = huge_app.csv`
  - `lib_ldf_mode = deep+`
- **Header Rules:**
  - Always include `<FS.h>` before `<LittleFS.h>`.
  - Use `<BLE.h>` (Arduino-ESP32 v4.0 API). Do **not** include legacy headers (`BLEDevice.h`, `BLEServer.h`, `BLEUtils.h`, `BLE2902.h`).
  - Use `BLEProperty::WriteNR` (not `WriteNoResponse`) and call `server.start()` once rather than `service.start()`.

## 2. Hardware & Peripheral Rules
- **DAC Ownership:** `AnalogAudioStream out` drives `GPIO25` and `GPIO26`. Do **not** call `out.begin(cfg)` before `a2dp_sink.start(...)`; `BluetoothA2DPSink` claims the continuous DAC driver internally.
- **GPIO Safety:** Never assign input buttons to DAC pins (`25, 26`), flash SPI pins (`6–11`), PSRAM pins (`16, 17`), or input-only pins without internal pull-ups (`34–39`).

## 3. Concurrency & Memory Discipline (WROOM-32)
- **No Flash I/O in Callbacks:** Never call `LittleFS.open()`, `write()`, or `remove()` inside BLE or A2DP callbacks. Stage incoming data or commands using `portMUX_TYPE` critical sections and execute LittleFS operations inside `loop()`.
- **Core 0 Watchdog:** Always keep a non-zero `vTaskDelay(pdMS_TO_TICKS(10))` in `loop()` so `IDLE0` does not hit stack canary or task watchdog resets.
- **Heap Budget:** Monitor `ESP.getFreeHeap()` and `ESP.getMaxAllocHeap()`. Keep audio DMA buffers compact (`buffer_size = 512`, `buffer_count = 4`) when both Bluetooth stacks are active.

## 4. BLE File Transfer Protocol
- Write `<path>|<byte_length>` to `6e400002-b5a3-f393-e0a9-e50e24dcca9e` before streaming binary chunks to `6e400003-b5a3-f393-e0a9-e50e24dcca9e`.
- Client uploads must use `writeValueWithResponse` (128-byte chunks with pacing) so LittleFS writes keep pace with GATT traffic.