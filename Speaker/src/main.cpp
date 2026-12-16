#include <Arduino.h>
#include <FS.h>
#include <LittleFS.h>
#include <cstring>
#include <string>
#include "AudioTools.h"
#include "BluetoothA2DPSink.h"
#include "app_types.h"
#include "audio_events.h"
#include "ble_manager.h"
#include "button_manager.h"
#include "eq_manager.h"

AnalogAudioStream out;            // GPIO25 (Left) & GPIO26 (Right)
BluetoothA2DPSink a2dp_sink(out);
std::string bt_device_name = DEFAULT_BT_NAME;

void loadBtNameFromLittleFS() {
  if (!LittleFS.exists(BT_NAME_CONFIG_PATH)) {
    return;
  }
  File f = LittleFS.open(BT_NAME_CONFIG_PATH, "r");
  if (!f || f.isDirectory()) {
    return;
  }
  char buf[32] = {0};
  size_t n = f.readBytes(buf, sizeof(buf) - 1);
  buf[n] = '\0';
  f.close();

  while (n > 0 && (buf[n - 1] == '\r' || buf[n - 1] == '\n' || buf[n - 1] == ' ')) {
    buf[--n] = '\0';
  }
  if (n > 0) {
    bt_device_name = buf;
  }
}

void onAvrcMetadata(uint8_t id, const uint8_t* text) {
  if (text == nullptr) {
    return;
  }
  const char* str = reinterpret_cast<const char*>(text);
  if (id == ESP_AVRC_MD_ATTR_TITLE) {
    updateBleTrackInfo(str, nullptr);
  } else if (id == ESP_AVRC_MD_ATTR_ARTIST) {
    updateBleTrackInfo(nullptr, str);
  }
}

void onConnectionStateChanged(esp_a2d_connection_state_t state, void* obj) {
  (void)obj;
  if (state == ESP_A2D_CONNECTION_STATE_CONNECTED) {
    queueSoundEvent(SoundEvent::CONNECTED, true);
  } else if (state == ESP_A2D_CONNECTION_STATE_DISCONNECTED) {
    resetPlaybackState();
    queueSoundEvent(SoundEvent::DISCONNECTED, true);
  }
  notifyBleInfo(true);
}

void onAudioStateChanged(esp_a2d_audio_state_t state, void* obj) {
  (void)obj;
  syncAudioStreamState(state);
  notifyBleInfo(true);
}

void onAvrcPlayStatusChanged(esp_avrc_playback_stat_t playback) {
  syncAvrcpPlayStatus(playback);
  notifyBleInfo(true);
}

void onVolumeChanged(int volume) {
  syncAvrcpVolume(volume);
  notifyBleInfo(true);
}

void configureDacOutput() {
  // Set compact DMA buffers before a2dp_sink.start() calls out.begin() internally.
  auto& cfg = out.config();
  cfg.rx_tx_mode = TX_MODE;
  cfg.sample_rate = SAMPLE_RATE;
  cfg.channels = CHANNELS;
  cfg.bits_per_sample = 16;
  cfg.buffer_size = 512;
  cfg.buffer_count = 4;
}

void initBluetoothSink() {
  // Keep both Classic BT and BLE controller memory active on the shared Bluedroid host.
  a2dp_sink.set_default_bt_mode(ESP_BT_MODE_BTDM);
  a2dp_sink.set_on_connection_state_changed(onConnectionStateChanged);
  a2dp_sink.set_on_audio_state_changed(onAudioStateChanged);
  a2dp_sink.set_on_volumechange(onVolumeChanged);
  a2dp_sink.set_avrc_rn_volumechange_completed(onVolumeChanged);
  a2dp_sink.set_avrc_metadata_attribute_mask(ESP_AVRC_MD_ATTR_TITLE | ESP_AVRC_MD_ATTR_ARTIST);
  a2dp_sink.set_avrc_metadata_callback(onAvrcMetadata);
  a2dp_sink.set_avrc_rn_playstatus_callback(onAvrcPlayStatusChanged);
  a2dp_sink.set_sample_rate_callback(setEqSampleRate);
  a2dp_sink.set_raw_stream_reader(processEqAudio);
  a2dp_sink.set_auto_reconnect(false);
  a2dp_sink.set_volume(getAvrcpVolume());
  a2dp_sink.start(bt_device_name.c_str());
}

void setup() {
  Serial.begin(115200);
  AudioLogger::instance().begin(Serial, AudioLogger::Error);

  if (!LittleFS.begin(false)) {
    Serial.println("LittleFS mount failed");
  }

  loadBtNameFromLittleFS();
  configureDacOutput();
  initEqManager();
  initAudioEvents(out);
  initButtonManager(a2dp_sink);

  initBluetoothSink();
  Serial.printf("After A2DP init -> Free heap: %u, Max alloc: %u\n",
                static_cast<unsigned>(ESP.getFreeHeap()),
                static_cast<unsigned>(ESP.getMaxAllocHeap()));

  initBleManager(a2dp_sink, bt_device_name.c_str());
  Serial.printf("After BLE init -> Free heap: %u, Max alloc: %u\n",
                static_cast<unsigned>(ESP.getFreeHeap()),
                static_cast<unsigned>(ESP.getMaxAllocHeap()));

  queueSoundEvent(SoundEvent::BT_STARTED, false);
}

void loop() {
  processPendingAudioEvent();
  pollButtonGestures();
  pollBleManager();
  pollSerialEqCli();
  vTaskDelay(pdMS_TO_TICKS(10));
}