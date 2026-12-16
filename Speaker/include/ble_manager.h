// include/ble_manager.h
#pragma once

#include "BluetoothA2DPSink.h"
#include "app_types.h"

void initBleManager(BluetoothA2DPSink& sink, const char* ble_device_name);
void updateBleTrackInfo(const char* title, const char* artist);
void notifyBleInfo(bool force = false);
void pollBleManager();