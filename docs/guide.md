# ESP-BT-SPEAKER Documentation

## 1. Hardware & Partitioning
- **Target Board:** Classic ESP32 (`upesy_wroom` in `Speaker/platformio.ini`)
- **Partition Scheme:** `huge_app.csv`
  - `app0`: `0x010000` (3,145,728 bytes)
  - `spiffs` (LittleFS): `0x310000` (917,504 bytes / 224 × 4096-byte blocks)
- **I2S DAC Wiring:**
  - `BCK` → GPIO 26
  - `WS / LCK` → GPIO 25
  - `DATA / DIN` → GPIO 22

---

## 2. LittleFS Configuration Files (`Speaker/data/`)

### `/bt_name.txt`
Plain-text Bluetooth device name (up to 28 characters).

### `/buttons.cfg`
Line-based button and combo rules:
```ini
<gpio>:<single>,<double>,<triple>,<long>
combo+<gpioA>+<gpioB>[+...]:<single>,<double>,<triple>,<long>
```

### `/eq.cfg`
Plain-text parametric EQ configuration:
```ini
pregain=-4.0
# band=<type>,<freq_hz>,<gain_db>,<q>
# Types: 0=LOW_SHELF, 1=PEAKING, 2=HIGH_SHELF
band=0,80.0,4.5,0.707
band=1,1200.0,1.5,1.000
```

### Audio Chime Slots
Raw 16-bit stereo PCM at `44100 Hz`:
- `/bt_start.raw` — Bluetooth Start
- `/connect.raw` — Device Connected
- `/disconnect.raw` — Device Disconnected

---

## 3. USB Factory Flasher (`Firmware` Tab)
The web app can provision new ESP32 boards over USB using **Web Serial** (`esptool-js`) without needing PlatformIO installed on the client machine:
1. Static binaries (`bootloader.bin`, `partitions.bin`, `firmware.bin`) and `/data/` files are served from `app/public/` according to `app/public/firmware/manifest.json`.
2. In the **Firmware** tab, enter the desired Bluetooth name (and optionally check **Use current UI Buttons & EQ configs**).
3. Click **Build & Flash ESP32 (USB)** to:
   - Pack `littlefs.bin` directly in the browser using `littlefs` WASM.
   - Flash `bootloader.bin` (`0x1000`), `partitions.bin` (`0x8000`), `firmware.bin` (`0x10000`), and `littlefs.bin` (`0x310000`) in one sequence.
   - Hard-reset the ESP32.

---

## 4. Customization
- **App Name:** Edit `APP_NAME` in `app/src/constants/ble.ts`.
- **Theme Colors:** Edit `darkPalette` and `lightPalette` in `app/src/theme/palette.tsx`.
