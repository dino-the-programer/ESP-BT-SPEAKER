// include/button_manager.h
#pragma once

#include "BluetoothA2DPSink.h"
#include "app_types.h"

void initButtonManager(BluetoothA2DPSink& sink);
bool reloadButtonManager();
void executeButtonAction(ButtonAction action);
void syncAvrcpVolume(int volume);
void setAvrcpVolume(int volume);
uint8_t getAvrcpVolume();
void syncAvrcpPlayStatus(esp_avrc_playback_stat_t status);
void syncAudioStreamState(esp_a2d_audio_state_t state);
void resetPlaybackState();
bool isPlaybackActive();
void pollButtonGestures();