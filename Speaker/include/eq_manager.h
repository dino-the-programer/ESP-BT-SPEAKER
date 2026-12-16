#pragma once

#include <stdint.h>
#include <stddef.h>

enum class EqFilterType : uint8_t {
  LOW_SHELF  = 0,
  PEAKING    = 1,
  HIGH_SHELF = 2
};

struct BiquadEQ {
  EqFilterType type;
  float freq;
  float gainDB;
  float q;

  // Normalized biquad coefficients (a0 = 1.0)
  float b0;
  float b1;
  float b2;
  float a1;
  float a2;

  // Stereo delay state (used exclusively by the A2DP audio task)
  float x1L, x2L, y1L, y2L;
  float x1R, x2R, y1R, y2R;
};

void initEqManager();
bool loadEQConfig();
bool saveEQConfig();

void setEqSampleRate(uint16_t rate);
void processEqAudio(const uint8_t* data, uint32_t len);

bool addEQBand(EqFilterType type, float freq, float gainDB, float q);
bool updateEQBand(size_t index, EqFilterType type, float freq, float gainDB, float q);
bool removeEQBand(size_t index);
void clearEQBands();

void setEqPreGain(float gainDB);
float getEqPreGain();

void setEqBypass(bool bypass);
bool isEqBypassed();

size_t getEqBandCount();
void pollSerialEqCli();
