// src/audio_events.cpp
#include "audio_events.h"
#include <FS.h>
#include <LittleFS.h>

namespace {

AnalogAudioStream* audio_out = nullptr;
volatile SoundEvent pending_event = SoundEvent::NONE;

const char* pathForEvent(SoundEvent event) {
  switch (event) {
    case SoundEvent::BT_STARTED:   return BT_START_PCM_PATH;
    case SoundEvent::CONNECTED:    return CONNECT_PCM_PATH;
    case SoundEvent::DISCONNECTED: return DISCONNECT_PCM_PATH;
    case SoundEvent::NONE:
    default:                       return nullptr;
  }
}

void streamPcmFile(const char* path) {
  if (audio_out == nullptr || path == nullptr || !LittleFS.exists(path)) {
    return;
  }

  File file = LittleFS.open(path, "r");
  if (!file || file.isDirectory()) {
    return;
  }

  constexpr size_t CHUNK_BYTES = 512;
  uint8_t buf[CHUNK_BYTES];

  while (file.available() > 0) {
    size_t read_len = file.read(buf, CHUNK_BYTES);
    if (read_len > 0) {
      audio_out->write(buf, read_len);
    }
  }

  file.close();
}

} // namespace

void initAudioEvents(AnalogAudioStream& dac_out) {
  audio_out = &dac_out;
  pending_event = SoundEvent::NONE;
}

void queueSoundEvent(SoundEvent event, bool overwrite) {
  if (event == SoundEvent::NONE) {
    return;
  }
  if (overwrite || pending_event == SoundEvent::NONE) {
    pending_event = event;
  }
}

void processPendingAudioEvent() {
  SoundEvent event = pending_event;
  if (event == SoundEvent::NONE) {
    return;
  }
  pending_event = SoundEvent::NONE;
  streamPcmFile(pathForEvent(event));
}