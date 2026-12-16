#pragma once

#include <Arduino.h>
#include <stdint.h>
#include <vector>

enum class SoundEvent : uint8_t {
  NONE = 0,
  BT_STARTED,
  CONNECTED,
  DISCONNECTED
};

enum class ButtonAction : uint8_t {
  NONE = 0,
  PLAY_PAUSE,
  PLAY,
  PAUSE,
  NEXT_TRACK,
  PREV_TRACK,
  VOLUME_UP,
  VOLUME_DOWN,
  DISCONNECT,
  RELOAD_BUTTONS
};

struct ButtonBinding {
  uint8_t gpio;
  ButtonAction single_press;
  ButtonAction double_press;
  ButtonAction triple_press;
  ButtonAction long_press;
};

struct ButtonRuntime {
  ButtonBinding cfg;
  bool last_reading;
  bool stable_state;
  uint32_t last_change_ms;
  uint32_t press_start_ms;
  uint32_t last_release_ms;
  uint8_t click_count;
  bool long_press_fired;
  bool waiting_multi_click;
  bool chord_suppressed;
};

struct ButtonComboBinding {
  std::vector<uint8_t> gpios;
  ButtonAction single_press;
  ButtonAction double_press;
  ButtonAction triple_press;
  ButtonAction long_press;
  bool all_pressed;
  uint32_t press_start_ms;
  uint32_t last_release_ms;
  uint8_t click_count;
  bool long_press_fired;
  bool waiting_multi_click;
};

constexpr const char* BUTTON_CONFIG_PATH  = "/buttons.cfg";
constexpr const char* BT_NAME_CONFIG_PATH = "/bt_name.txt";
constexpr const char* EQ_CONFIG_PATH      = "/eq.cfg";
constexpr const char* BT_START_PCM_PATH   = "/bt_start.raw";
constexpr const char* CONNECT_PCM_PATH    = "/connect.raw";
constexpr const char* DISCONNECT_PCM_PATH = "/disconnect.raw";
constexpr const char* DEFAULT_BT_NAME     = "ESP32_DAC_Speaker";

constexpr uint32_t SAMPLE_RATE  = 44100;
constexpr uint8_t  CHANNELS     = 2;
constexpr size_t   EQ_MAX_BANDS = 16;

constexpr uint32_t BTN_DEBOUNCE_MS    = 35;
constexpr uint32_t BTN_LONG_PRESS_MS  = 650;
constexpr uint32_t BTN_MULTI_CLICK_MS = 280;
constexpr uint8_t  BTN_VOLUME_STEP    = 8;