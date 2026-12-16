# ESP-BT-SPEAKER

ESP32 Bluetooth Classic (A2DP) audio sink with a real-time parametric equalizer, customizable hardware button gestures, LittleFS audio chimes, and a React/Vite companion web app (**ESP-BT-SPEAKER**) featuring Web Bluetooth control and a one-click USB WebSerial factory flasher.

## Repository Structure

```text
├── Speaker/                  # PlatformIO ESP32 firmware
│   ├── src/                  # Firmware source code
│   ├── data/                 # Default LittleFS files (bt_name.txt, buttons.cfg, eq.cfg, *.raw)
│   └── platformio.ini        # PlatformIO config (upesy_wroom, huge_app.csv, LittleFS)
├── app/                      # React + TypeScript + Vite companion web app
│   ├── public/               # Static firmware binaries, manifest.json, and /data assets
│   └── src/                  # Components, hooks, theme palette, and WebSerial/LittleFS utilities
├── docs/                     # Project documentation
│   └── guide.md              # Detailed setup, flashing, BLE, EQ, and config reference
└── .github/workflows/        # CI/CD for GitHub Pages (app) and GitHub Releases (firmware)
```

## Features

### ESP32 Firmware (`Speaker/`)
- **Bluetooth Classic A2DP Sink** outputting 16-bit stereo PCM (44.1 kHz / 48 kHz) to an external I2S DAC.
- **Dynamic Parametric Equalizer** (`/eq.cfg`) with `LOW_SHELF`, `PEAKING`, and `HIGH_SHELF` biquad filters.
- **Configurable Hardware Buttons** (`/buttons.cfg`) supporting single-GPIO and multi-GPIO combo rules with `Single`, `Double`, `Triple`, and `Long` press actions.
- **Custom Chimes** (`/bt_start.raw`, `/connect.raw`, `/disconnect.raw`) stored on LittleFS.
- **BLE GATT Interface** for live playback/volume/EQ control, telemetry, and LittleFS file upload/fetch/delete.

### Companion Web App (`app/`)
- **Home:** Now Playing metadata, playback transport, volume slider, and compact EQ.
- **Equalizer:** Interactive frequency-response canvas with draggable band nodes, vertical faders, presets, and live BLE updates.
- **Audio & Files:** Slot manager (`Bluetooth Start`, `Device Connected`, `Device Disconnected`) and waveform editor with movable trim/fade handles, auto-zoom, and animated playhead.
- **Buttons:** Visual rule builder for `/buttons.cfg` with BLE sync.
- **Firmware:** USB WebSerial factory flasher (`esptool-js` + browser-built `littlefs.bin` via WASM) to flash firmware and LittleFS with a custom Bluetooth name in one go.
- **Developer Mode:** Full BLE GATT telemetry, custom command bar, LittleFS file manager, and console log.
- **Theming:** Dark and Light themes with a header toggle, configured in `app/src/theme/palette.tsx`.

## Quick Start

### Using the App & Flashing Firmware (No Setup Required)
- Open [ESP-BT-SPEAKER](https://dino-the-programer.github.io/ESP-BT-SPEAKER/) in **Chrome** or **Edge** (required for Web Bluetooth and Web Serial).
- You do **not** need to install PlatformIO, clone the repo, or compile anything to flash an ESP32 — the **Firmware** tab pulls the released firmware binaries and flashes them along with your custom Bluetooth name and LittleFS files in one click over USB.

### Modifying the Web App (Optional)
Only needed if you want to customize or develop the web interface locally:
```bash
cd app
npm install
npm run dev
```

### Modifying the Firmware (Optional)
Only needed if you want to change the ESP32 firmware code:
```bash
cd Speaker
pio run
```
Pushing changes in `Speaker/` to `main` automatically builds and publishes a new firmware release on GitHub.

## CI/CD Workflows
- [deploy-pages.yml](.github/workflows/deploy-pages.yml): Deploys `app/` to GitHub Pages on pushes to `main` touching `app/**`.
- [release-firmware.yml](.github/workflows/release-firmware.yml): Builds `Speaker/` with PlatformIO and creates a GitHub Release with `firmware.bin`, `bootloader.bin`, and `partitions.bin` on pushes to `main` touching `Speaker/**`.

For full details, see [docs/guide.md](docs/guide.md).
