// include/audio_events.h
#pragma once

#include "AudioTools.h"
#include "app_types.h"

void initAudioEvents(AnalogAudioStream& dac_out);
void queueSoundEvent(SoundEvent event, bool overwrite = false);
void processPendingAudioEvent();