# Implementation Plan: ESP32 Dual-Mode A2DP + BLE Speaker & Web Studio

## 1. Hardware & Partition Target
- **MCU:** ESP32 WROOM-32 (`board = upesy_wroom`, `huge_app.csv` partition table with ~896 KB LittleFS).
- **Audio Output:** Internal 8-bit/16-bit scaled continuous DAC on `GPIO25` (Left) and `GPIO26` (Right) at `44100 Hz`, 2 channels, s16le.
- **Inputs:** Active-low momentary pushbuttons with internal pull-ups (`INPUT_PULLUP`) on safe GPIOs (`4, 5, 13, 14, 15, 18, 19, 21, 22, 23, 27, 32, 33`).

## 2. Firmware Architecture
- **`include/app_types.h`:** Shared enums (`SoundEvent`, `ButtonAction`), runtime button/combo structs, LittleFS file paths (`/buttons.cfg`, `/bt_name.txt`, `/bt_start.raw`, `/connect.raw`, `/disconnect.raw`), and debounce/gesture timing constants.
- **`src/audio_events.cpp`:** Non-blocking event queue (`queueSoundEvent`) drained in `loop()` via `processPendingAudioEvent()` to stream 512-byte PCM chunks from LittleFS to `AnalogAudioStream`.
- **`src/button_manager.cpp`:** Parses `/buttons.cfg` at boot or on `INIT_BUTTONS` / `RELOAD_BUTTONS`; evaluates 35 ms debounce, single/double/triple clicks (280 ms window), long press (650 ms), and multi-GPIO chords (`combo+32+33:...`).
- **`src/ble_manager.cpp`:** Exposes three GATT services via `<BLE.h>`:
  - **File Server (`6e400001-...`):** Metadata (`6e400002-...`, `/path|size` or `DEL:/path`) + Data (`6e400003-...`) buffered through an 8192-byte critical-section staging buffer and flushed to LittleFS in `loop()`.
  - **Trigger Endpoint (`6e400010-...`):** Command characteristic (`6e400011-...`) supporting playback, volume (`VOL:<0-127>`), `DISCONNECT`, `INIT_BUTTONS`, `SET_BT_NAME:<name>`, `INFO`, and `REBOOT`.
  - **Telemetry Endpoint (`6e400020-...`):** Read/Notify characteristic (`6e400021-...`) emitting JSON state (`connected`, `playing`, `vol`, `title`, `artist`, `heap`).
- **`src/main.cpp`:** Mounts LittleFS, loads `/bt_name.txt`, registers A2DP/AVRCP callbacks, initializes Bluetooth stacks, and runs `loop()` with a `10 ms` FreeRTOS yield.

## 3. Web Bluetooth Companion (`esp32_pcm_converter.html`)
- Resamples browser-decoded audio (`OfflineAudioContext`) to 44.1 kHz stereo s16le `.raw` with trim, edge fade, and gain scaling.
- Generates `/buttons.cfg` visually for single pins and multi-pin combos.
- Connects over Web Bluetooth (`optionalServices` covering all three UUIDs), subscribes to telemetry notifications, sends trigger commands, and uploads files using paced 128-byte `writeValueWithResponse` chunks.

## 4. Remaining Milestones
1. Resolve ESP32 Classic BT + BLE controller coexistence (`ESP_BT_MODE_BTDM` vs. single-mode memory release / heap budget).
2. Verify end-to-end BLE `.raw` upload and LittleFS chime playback without dropping bytes or triggering Core 0 watchdogs.
3. Finalize persistent boot verification across power cycles for `/bt_name.txt` and `/buttons.cfg`.