// src/button_manager.cpp
#include "button_manager.h"
#include "ble_manager.h"
#include <FS.h>
#include <LittleFS.h>
#include <algorithm>
#include <cstring>
#include <vector>

namespace {

BluetoothA2DPSink* a2dp = nullptr;
std::vector<ButtonRuntime> buttons;
std::vector<ButtonComboBinding> combos;
volatile uint8_t current_volume = 100;
volatile bool has_avrc_playstatus = false;
volatile bool avrc_is_playing = false;
volatile bool fallback_is_playing = false;

char* trimWhitespace(char* str) {
  while (*str == ' ' || *str == '\t' || *str == '\r' || *str == '\n') {
    ++str;
  }
  size_t len = strlen(str);
  while (len > 0 && (str[len - 1] == ' ' || str[len - 1] == '\t' ||
                     str[len - 1] == '\r' || str[len - 1] == '\n')) {
    str[--len] = '\0';
  }
  return str;
}

ButtonAction parseAction(const char* raw) {
  char token[24];
  strncpy(token, raw, sizeof(token) - 1);
  token[sizeof(token) - 1] = '\0';
  char* clean = trimWhitespace(token);

  if (strcasecmp(clean, "PLAY_PAUSE") == 0)     return ButtonAction::PLAY_PAUSE;
  if (strcasecmp(clean, "PLAY") == 0)           return ButtonAction::PLAY;
  if (strcasecmp(clean, "PAUSE") == 0)          return ButtonAction::PAUSE;
  if (strcasecmp(clean, "NEXT_TRACK") == 0)     return ButtonAction::NEXT_TRACK;
  if (strcasecmp(clean, "PREV_TRACK") == 0)     return ButtonAction::PREV_TRACK;
  if (strcasecmp(clean, "VOLUME_UP") == 0)      return ButtonAction::VOLUME_UP;
  if (strcasecmp(clean, "VOLUME_DOWN") == 0)    return ButtonAction::VOLUME_DOWN;
  if (strcasecmp(clean, "DISCONNECT") == 0)     return ButtonAction::DISCONNECT;
  if (strcasecmp(clean, "RELOAD_BUTTONS") == 0) return ButtonAction::RELOAD_BUTTONS;
  return ButtonAction::NONE;
}

bool isSafeInputGpio(uint8_t gpio) {
  if (gpio == 25 || gpio == 26) return false;
  if (gpio >= 6 && gpio <= 11) return false;
  if (gpio >= 16 && gpio <= 17) return false;
  if (gpio >= 34) return false;
  return true;
}

bool parsePositiveGpio(const char* token, uint8_t& out_gpio) {
  char buf[12];
  strncpy(buf, token, sizeof(buf) - 1);
  buf[sizeof(buf) - 1] = '\0';
  char* clean = trimWhitespace(buf);

  char* end_ptr = nullptr;
  long val = strtol(clean, &end_ptr, 10);
  if (end_ptr == clean || val < 0 || val > 33) {
    return false;
  }
  uint8_t gpio = static_cast<uint8_t>(val);
  if (!isSafeInputGpio(gpio)) {
    return false;
  }
  out_gpio = gpio;
  return true;
}

ButtonRuntime* findButtonByGpio(uint8_t gpio) {
  for (auto& btn : buttons) {
    if (btn.cfg.gpio == gpio) {
      return &btn;
    }
  }
  return nullptr;
}

void registerButton(const ButtonBinding& binding) {
  if (findButtonByGpio(binding.gpio) != nullptr) {
    return;
  }
  pinMode(binding.gpio, INPUT_PULLUP);
  ButtonRuntime rt{};
  rt.cfg = binding;
  rt.last_reading = HIGH;
  rt.stable_state = HIGH;
  buttons.push_back(rt);
}

void ensureGpioRegistered(uint8_t gpio) {
  if (findButtonByGpio(gpio) != nullptr) {
    return;
  }
  registerButton({
    gpio,
    ButtonAction::NONE,
    ButtonAction::NONE,
    ButtonAction::NONE,
    ButtonAction::NONE
  });
}

bool parseComboLine(char* target_part, char* actions_part) {
  ButtonComboBinding combo{};
  char* cursor = target_part + 6; // Skip "combo+"

  while (*cursor != '\0') {
    char* plus = strchr(cursor, '+');
    if (plus != nullptr) {
      *plus = '\0';
    }
    uint8_t gpio = 0;
    if (!parsePositiveGpio(cursor, gpio)) {
      return false;
    }
    if (std::find(combo.gpios.begin(), combo.gpios.end(), gpio) == combo.gpios.end()) {
      combo.gpios.push_back(gpio);
    }
    if (plus == nullptr) {
      break;
    }
    cursor = plus + 1;
  }

  char* parts[4] = {nullptr, nullptr, nullptr, nullptr};
  size_t count = 0;
  char* act_cursor = actions_part;
  while (count < 4) {
    parts[count++] = act_cursor;
    char* comma = strchr(act_cursor, ',');
    if (comma == nullptr) {
      break;
    }
    *comma = '\0';
    act_cursor = comma + 1;
  }

  combo.single_press = (count > 0) ? parseAction(parts[0]) : ButtonAction::NONE;
  combo.double_press = (count > 1) ? parseAction(parts[1]) : ButtonAction::NONE;
  combo.triple_press = (count > 2) ? parseAction(parts[2]) : ButtonAction::NONE;
  combo.long_press   = (count > 3) ? parseAction(parts[3]) : ButtonAction::NONE;

  bool has_any = (combo.single_press != ButtonAction::NONE) ||
                   (combo.double_press != ButtonAction::NONE) ||
                   (combo.triple_press != ButtonAction::NONE) ||
                   (combo.long_press   != ButtonAction::NONE);
  if (combo.gpios.size() < 2 || !has_any) {
    return false;
  }

  for (uint8_t gpio : combo.gpios) {
    ensureGpioRegistered(gpio);
  }
  combos.push_back(combo);
  return true;
}

bool parseSingleLine(char* pin_part, char* actions_part, ButtonBinding& out) {
  uint8_t gpio = 0;
  if (!parsePositiveGpio(pin_part, gpio)) {
    return false;
  }

  char* parts[4] = {nullptr, nullptr, nullptr, nullptr};
  size_t count = 0;
  char* cursor = actions_part;
  while (count < 4) {
    parts[count++] = cursor;
    char* comma = strchr(cursor, ',');
    if (comma == nullptr) {
      break;
    }
    *comma = '\0';
    cursor = comma + 1;
  }

  out.gpio = gpio;
  out.single_press = (count > 0) ? parseAction(parts[0]) : ButtonAction::NONE;
  out.double_press = (count > 1) ? parseAction(parts[1]) : ButtonAction::NONE;
  out.triple_press = (count > 2) ? parseAction(parts[2]) : ButtonAction::NONE;
  out.long_press   = (count > 3) ? parseAction(parts[3]) : ButtonAction::NONE;
  return true;
}

void parseConfigLine(char* line) {
  char* hash = strchr(line, '#');
  if (hash != nullptr) {
    *hash = '\0';
  }

  char* clean = trimWhitespace(line);
  char* colon = strchr(clean, ':');
  if (*clean == '\0' || colon == nullptr) {
    return;
  }
  *colon = '\0';

  char* left = trimWhitespace(clean);
  char* right = colon + 1;

  if (strncasecmp(left, "combo+", 6) == 0) {
    parseComboLine(left, right);
    return;
  }

  ButtonBinding binding{};
  if (parseSingleLine(left, right, binding)) {
    registerButton(binding);
  }
}

void loadBindingsFromLittleFS() {
  buttons.clear();
  combos.clear();

  if (!LittleFS.exists(BUTTON_CONFIG_PATH)) {
    return;
  }

  File file = LittleFS.open(BUTTON_CONFIG_PATH, "r");
  if (!file || file.isDirectory()) {
    return;
  }

  char line[160];
  while (file.available() > 0) {
    size_t len = file.readBytesUntil('\n', line, sizeof(line) - 1);
    line[len] = '\0';
    parseConfigLine(line);
  }
  file.close();
}

void ensureFallbackButton() {
  if (!buttons.empty()) {
    return;
  }
  registerButton({
    13,
    ButtonAction::PLAY_PAUSE,
    ButtonAction::NEXT_TRACK,
    ButtonAction::PREV_TRACK,
    ButtonAction::VOLUME_UP
  });
}

void stepVolume(int delta) {
  int next_vol = static_cast<int>(current_volume) + delta;
  if (next_vol < 0) next_vol = 0;
  if (next_vol > 127) next_vol = 127;
  current_volume = static_cast<uint8_t>(next_vol);
  if (a2dp != nullptr) {
    a2dp->set_volume(current_volume);
  }
  notifyBleInfo(true);
}

template <typename GestureMap>
void dispatchGestureClicks(const GestureMap& map, uint8_t clicks) {
  if (clicks == 1)      executeButtonAction(map.single_press);
  else if (clicks == 2) executeButtonAction(map.double_press);
  else if (clicks >= 3) executeButtonAction(map.triple_press);
}

void updateDebounceState(ButtonRuntime& btn, uint32_t now) {
  bool reading = digitalRead(btn.cfg.gpio);
  if (reading != btn.last_reading) {
    btn.last_reading = reading;
    btn.last_change_ms = now;
  }

  if ((now - btn.last_change_ms) >= BTN_DEBOUNCE_MS && reading != btn.stable_state) {
    btn.stable_state = reading;
    if (btn.stable_state == LOW) {
      btn.press_start_ms = now;
      btn.long_press_fired = false;
      btn.chord_suppressed = false;
    } else {
      if (!btn.long_press_fired && !btn.chord_suppressed) {
        btn.click_count++;
        btn.last_release_ms = now;
        btn.waiting_multi_click = true;
      }
      btn.chord_suppressed = false;
    }
  }
}

void evaluateCombos(uint32_t now) {
  for (auto& combo : combos) {
    bool all_low = true;
    std::vector<ButtonRuntime*> members;
    members.reserve(combo.gpios.size());

    for (uint8_t gpio : combo.gpios) {
      ButtonRuntime* rt = findButtonByGpio(gpio);
      if (rt == nullptr || rt->stable_state != LOW) {
        all_low = false;
        break;
      }
      members.push_back(rt);
    }

    if (all_low) {
      for (ButtonRuntime* rt : members) {
        rt->chord_suppressed = true;
        rt->click_count = 0;
        rt->waiting_multi_click = false;
        rt->long_press_fired = true;
      }

      if (!combo.all_pressed) {
        combo.all_pressed = true;
        combo.press_start_ms = now;
        combo.long_press_fired = false;
      } else if (!combo.long_press_fired &&
                 (now - combo.press_start_ms) >= BTN_LONG_PRESS_MS) {
        combo.long_press_fired = true;
        combo.click_count = 0;
        combo.waiting_multi_click = false;
        executeButtonAction(combo.long_press);
      }
    } else if (combo.all_pressed) {
      combo.all_pressed = false;
      if (!combo.long_press_fired) {
        combo.click_count++;
        combo.last_release_ms = now;
        combo.waiting_multi_click = true;
      }
    }

    if (!combo.all_pressed && combo.waiting_multi_click &&
        (now - combo.last_release_ms) >= BTN_MULTI_CLICK_MS) {
      uint8_t count = combo.click_count;
      combo.click_count = 0;
      combo.waiting_multi_click = false;
      dispatchGestureClicks(combo, count);
    }
  }
}

void evaluateSingleGestures(ButtonRuntime& btn, uint32_t now) {
  if (btn.chord_suppressed) {
    return;
  }

  if (btn.stable_state == LOW && !btn.long_press_fired &&
      (now - btn.press_start_ms) >= BTN_LONG_PRESS_MS) {
    btn.long_press_fired = true;
    btn.click_count = 0;
    btn.waiting_multi_click = false;
    executeButtonAction(btn.cfg.long_press);
  }

  if (btn.stable_state == HIGH && btn.waiting_multi_click &&
      (now - btn.last_release_ms) >= BTN_MULTI_CLICK_MS) {
    uint8_t count = btn.click_count;
    btn.click_count = 0;
    btn.waiting_multi_click = false;
    dispatchGestureClicks(btn.cfg, count);
  }
}

} // namespace

void initButtonManager(BluetoothA2DPSink& sink) {
  a2dp = &sink;
  loadBindingsFromLittleFS();
  ensureFallbackButton();
}

bool reloadButtonManager() {
  if (a2dp == nullptr) {
    return false;
  }
  for (auto& btn : buttons) {
    pinMode(btn.cfg.gpio, INPUT);
  }
  loadBindingsFromLittleFS();
  ensureFallbackButton();
  return true;
}

void executeButtonAction(ButtonAction action) {
  if (action == ButtonAction::NONE || a2dp == nullptr) {
    return;
  }

  if (action == ButtonAction::RELOAD_BUTTONS) {
    reloadButtonManager();
    return;
  }

  if (action == ButtonAction::DISCONNECT) {
    if (a2dp->is_connected()) {
      a2dp->disconnect();
    }
    return;
  }

  if (action == ButtonAction::VOLUME_UP) {
    stepVolume(static_cast<int>(BTN_VOLUME_STEP));
    return;
  }

  if (action == ButtonAction::VOLUME_DOWN) {
    stepVolume(-static_cast<int>(BTN_VOLUME_STEP));
    return;
  }

  if (!a2dp->is_connected()) {
    return;
  }

  switch (action) {
    case ButtonAction::PLAY_PAUSE:
      if (isPlaybackActive()) {
        avrc_is_playing = false;
        fallback_is_playing = false;
        a2dp->pause();
      } else {
        avrc_is_playing = true;
        fallback_is_playing = true;
        a2dp->play();
      }
      notifyBleInfo(true);
      break;
    case ButtonAction::PLAY:
      avrc_is_playing = true;
      fallback_is_playing = true;
      a2dp->play();
      notifyBleInfo(true);
      break;
    case ButtonAction::PAUSE:
      avrc_is_playing = false;
      fallback_is_playing = false;
      a2dp->pause();
      notifyBleInfo(true);
      break;
    case ButtonAction::NEXT_TRACK:     a2dp->next(); break;
    case ButtonAction::PREV_TRACK:     a2dp->previous(); break;
    case ButtonAction::VOLUME_UP:
    case ButtonAction::VOLUME_DOWN:
    case ButtonAction::DISCONNECT:
    case ButtonAction::RELOAD_BUTTONS:
    case ButtonAction::NONE:
    default:                           break;
  }
}

void syncAvrcpVolume(int volume) {
  if (volume < 0) volume = 0;
  if (volume > 127) volume = 127;
  current_volume = static_cast<uint8_t>(volume);
}

void setAvrcpVolume(int volume) {
  syncAvrcpVolume(volume);
  if (a2dp != nullptr) {
    a2dp->set_volume(current_volume);
  }
  notifyBleInfo(true);
}

uint8_t getAvrcpVolume() {
  return current_volume;
}

void syncAvrcpPlayStatus(esp_avrc_playback_stat_t status) {
  if (status == ESP_AVRC_PLAYBACK_PLAYING ||
      status == ESP_AVRC_PLAYBACK_FWD_SEEK ||
      status == ESP_AVRC_PLAYBACK_REV_SEEK) {
    has_avrc_playstatus = true;
    avrc_is_playing = true;
    fallback_is_playing = true;
  } else if (status == ESP_AVRC_PLAYBACK_PAUSED ||
             status == ESP_AVRC_PLAYBACK_STOPPED) {
    has_avrc_playstatus = true;
    avrc_is_playing = false;
    fallback_is_playing = false;
  }
}

void syncAudioStreamState(esp_a2d_audio_state_t state) {
  fallback_is_playing = (state == ESP_A2D_AUDIO_STATE_STARTED);
}

void resetPlaybackState() {
  has_avrc_playstatus = false;
  avrc_is_playing = false;
  fallback_is_playing = false;
}

bool isPlaybackActive() {
  if (a2dp == nullptr || !a2dp->is_connected()) {
    return false;
  }
  return has_avrc_playstatus ? avrc_is_playing : fallback_is_playing;
}

void pollButtonGestures() {
  uint32_t now = millis();
  for (auto& btn : buttons) {
    updateDebounceState(btn, now);
  }
  evaluateCombos(now);
  for (auto& btn : buttons) {
    evaluateSingleGestures(btn, now);
  }
}