#include "eq_manager.h"
#include "app_types.h"
#include <Arduino.h>
#include <FS.h>
#include <LittleFS.h>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

namespace {

constexpr float kPi = 3.14159265358979323846f;

portMUX_TYPE eqMux = portMUX_INITIALIZER_UNLOCKED;

std::vector<BiquadEQ> eqBands;
std::vector<BiquadEQ> dspBands;

float masterPreGainDB = 0.0f;
float stagedPreGainLinear = 1.0f;
bool stagedBypass = false;
uint32_t eqSampleRate = SAMPLE_RATE;
volatile uint32_t configVersion = 1;

// Owned exclusively by processEqAudio() on the A2DP audio task
uint32_t appliedVersion = 0;
float dspPreGainLinear = 1.0f;
bool dspBypass = false;

char serialLine[96] = {0};
size_t serialLen = 0;

float clampFloat(float v, float lo, float hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v;
}

float dbToLinear(float db) {
  return powf(10.0f, db / 20.0f);
}

void clearDelayState(BiquadEQ& b) {
  b.x1L = b.x2L = b.y1L = b.y2L = 0.0f;
  b.x1R = b.x2R = b.y1R = b.y2R = 0.0f;
}

void sanitizeParams(EqFilterType& type, float& freq, float& gainDB, float& q, uint32_t sr) {
  uint8_t rawType = static_cast<uint8_t>(type);
  if (rawType > 2) {
    type = EqFilterType::PEAKING;
  }
  float nyquistSafe = static_cast<float>(sr) * 0.48f;
  freq = clampFloat(freq, 10.0f, nyquistSafe);
  gainDB = clampFloat(gainDB, -24.0f, 24.0f);
  q = clampFloat(q, 0.1f, 20.0f);
}

void computeBiquadCoefficients(BiquadEQ& b, uint32_t sampleRate) {
  uint32_t sr = (sampleRate >= 8000) ? sampleRate : SAMPLE_RATE;
  sanitizeParams(b.type, b.freq, b.gainDB, b.q, sr);

  const float A = powf(10.0f, b.gainDB / 40.0f);
  const float w0 = 2.0f * kPi * b.freq / static_cast<float>(sr);
  const float cosW0 = cosf(w0);
  const float sinW0 = sinf(w0);
  const float alpha = sinW0 / (2.0f * b.q);

  float b0 = 1.0f, b1 = 0.0f, b2 = 0.0f;
  float a0 = 1.0f, a1 = 0.0f, a2 = 0.0f;

  switch (b.type) {
    case EqFilterType::LOW_SHELF: {
      const float twoSqrtAAlpha = 2.0f * sqrtf(A) * alpha;
      b0 = A * ((A + 1.0f) - (A - 1.0f) * cosW0 + twoSqrtAAlpha);
      b1 = 2.0f * A * ((A - 1.0f) - (A + 1.0f) * cosW0);
      b2 = A * ((A + 1.0f) - (A - 1.0f) * cosW0 - twoSqrtAAlpha);
      a0 = (A + 1.0f) + (A - 1.0f) * cosW0 + twoSqrtAAlpha;
      a1 = -2.0f * ((A - 1.0f) + (A + 1.0f) * cosW0);
      a2 = (A + 1.0f) + (A - 1.0f) * cosW0 - twoSqrtAAlpha;
      break;
    }
    case EqFilterType::HIGH_SHELF: {
      const float twoSqrtAAlpha = 2.0f * sqrtf(A) * alpha;
      b0 = A * ((A + 1.0f) + (A - 1.0f) * cosW0 + twoSqrtAAlpha);
      b1 = -2.0f * A * ((A - 1.0f) + (A + 1.0f) * cosW0);
      b2 = A * ((A + 1.0f) + (A - 1.0f) * cosW0 - twoSqrtAAlpha);
      a0 = (A + 1.0f) - (A - 1.0f) * cosW0 + twoSqrtAAlpha;
      a1 = 2.0f * ((A - 1.0f) - (A + 1.0f) * cosW0);
      a2 = (A + 1.0f) - (A - 1.0f) * cosW0 - twoSqrtAAlpha;
      break;
    }
    case EqFilterType::PEAKING:
    default: {
      const float alphaMulA = alpha * A;
      const float alphaDivA = alpha / A;
      b0 = 1.0f + alphaMulA;
      b1 = -2.0f * cosW0;
      b2 = 1.0f - alphaMulA;
      a0 = 1.0f + alphaDivA;
      a1 = -2.0f * cosW0;
      a2 = 1.0f - alphaDivA;
      break;
    }
  }

  if (fabsf(a0) < 1e-12f) {
    b.b0 = 1.0f;
    b.b1 = 0.0f;
    b.b2 = 0.0f;
    b.a1 = 0.0f;
    b.a2 = 0.0f;
    return;
  }

  const float invA0 = 1.0f / a0;
  b.b0 = b0 * invA0;
  b.b1 = b1 * invA0;
  b.b2 = b2 * invA0;
  b.a1 = a1 * invA0;
  b.a2 = a2 * invA0;
}

BiquadEQ makeBand(EqFilterType type, float freq, float gainDB, float q, uint32_t sampleRate) {
  BiquadEQ b{};
  b.type = type;
  b.freq = freq;
  b.gainDB = gainDB;
  b.q = q;
  clearDelayState(b);
  computeBiquadCoefficients(b, sampleRate);
  return b;
}

void buildDefaultBands(std::vector<BiquadEQ>& out, uint32_t sampleRate) {
  out.clear();
  out.push_back(makeBand(EqFilterType::LOW_SHELF,  80.0f,    0.0f, 0.707f, sampleRate));
  out.push_back(makeBand(EqFilterType::PEAKING,    250.0f,   0.0f, 1.400f, sampleRate));
  out.push_back(makeBand(EqFilterType::PEAKING,    1200.0f,  0.0f, 1.000f, sampleRate));
  out.push_back(makeBand(EqFilterType::PEAKING,    4500.0f,  0.0f, 2.000f, sampleRate));
  out.push_back(makeBand(EqFilterType::HIGH_SHELF, 10000.0f, 0.0f, 0.707f, sampleRate));
}

void syncDspSnapshotIfNeeded() {
  uint32_t ver = configVersion;
  if (ver == appliedVersion) {
    return;
  }

  portENTER_CRITICAL(&eqMux);
  dspPreGainLinear = stagedPreGainLinear;
  dspBypass = stagedBypass;
  size_t count = std::min(eqBands.size(), EQ_MAX_BANDS);
  size_t oldCount = dspBands.size();
  dspBands.resize(count);
  for (size_t i = 0; i < count; ++i) {
    const BiquadEQ& src = eqBands[i];
    BiquadEQ& dst = dspBands[i];
    bool resetState = (i >= oldCount) || (dst.type != src.type);
    dst.type = src.type;
    dst.freq = src.freq;
    dst.gainDB = src.gainDB;
    dst.q = src.q;
    dst.b0 = src.b0;
    dst.b1 = src.b1;
    dst.b2 = src.b2;
    dst.a1 = src.a1;
    dst.a2 = src.a2;
    if (resetState) {
      clearDelayState(dst);
    }
  }
  appliedVersion = configVersion;
  portEXIT_CRITICAL(&eqMux);
}

void handleSerialCliLine(const char* raw) {
  char line[96];
  snprintf(line, sizeof(line), "%s", raw);
  char* s = line;
  while (*s == ' ' || *s == '\t' || *s == '\r' || *s == '\n') {
    ++s;
  }
  size_t n = strlen(s);
  while (n > 0 && (s[n - 1] == ' ' || s[n - 1] == '\t' || s[n - 1] == '\r' || s[n - 1] == '\n')) {
    s[--n] = '\0';
  }
  if (*s == '\0') {
    return;
  }

  float fval = 0.0f;
  int typeInt = 0;
  float freq = 0.0f, gain = 0.0f, q = 0.0f;
  unsigned idx = 0;

  if (sscanf(s, "pregain=%f", &fval) == 1) {
    setEqPreGain(fval);
    Serial.printf("EQ pregain=%.2f dB\n", getEqPreGain());
  } else if (sscanf(s, "bypass=%d", &typeInt) == 1) {
    setEqBypass(typeInt != 0);
    Serial.printf("EQ bypass=%d\n", isEqBypassed() ? 1 : 0);
  } else if (sscanf(s, "set=%u,%d,%f,%f,%f", &idx, &typeInt, &freq, &gain, &q) == 5) {
    bool ok = updateEQBand(idx, static_cast<EqFilterType>(typeInt), freq, gain, q);
    Serial.printf("EQ update[%u]: %s\n", idx, ok ? "OK" : "FAIL");
  } else if (sscanf(s, "band=%d,%f,%f,%f", &typeInt, &freq, &gain, &q) == 4) {
    bool ok = addEQBand(static_cast<EqFilterType>(typeInt), freq, gain, q);
    Serial.printf("EQ add: %s (count=%u)\n", ok ? "OK" : "FULL", static_cast<unsigned>(getEqBandCount()));
  } else if (sscanf(s, "del=%u", &idx) == 1) {
    bool ok = removeEQBand(idx);
    Serial.printf("EQ del[%u]: %s\n", idx, ok ? "OK" : "FAIL");
  } else if (strcasecmp(s, "clear") == 0) {
    clearEQBands();
    Serial.println("EQ cleared");
  } else if (strcasecmp(s, "save") == 0) {
    Serial.printf("EQ save: %s\n", saveEQConfig() ? "OK" : "FAIL");
  } else if (strcasecmp(s, "load") == 0) {
    Serial.printf("EQ load: %s\n", loadEQConfig() ? "OK" : "FAIL");
  }
}

} // namespace

void initEqManager() {
  eqBands.reserve(EQ_MAX_BANDS);
  dspBands.reserve(EQ_MAX_BANDS);

  if (!loadEQConfig()) {
    std::vector<BiquadEQ> defaults;
    defaults.reserve(EQ_MAX_BANDS);
    buildDefaultBands(defaults, eqSampleRate);
    portENTER_CRITICAL(&eqMux);
    masterPreGainDB = 0.0f;
    stagedPreGainLinear = 1.0f;
    stagedBypass = false;
    eqBands.swap(defaults);
    ++configVersion;
    portEXIT_CRITICAL(&eqMux);
    saveEQConfig();
  }
}

bool loadEQConfig() {
  if (!LittleFS.exists(EQ_CONFIG_PATH)) {
    return false;
  }

  File file = LittleFS.open(EQ_CONFIG_PATH, "r");
  if (!file || file.isDirectory()) {
    return false;
  }

  uint32_t srSnapshot = SAMPLE_RATE;
  portENTER_CRITICAL(&eqMux);
  srSnapshot = eqSampleRate;
  portEXIT_CRITICAL(&eqMux);

  std::vector<BiquadEQ> loaded;
  loaded.reserve(EQ_MAX_BANDS);
  float newPreGainDB = 0.0f;
  bool bypassFlag = false;

  char line[128];
  while (file.available() > 0) {
    size_t len = file.readBytesUntil('\n', line, sizeof(line) - 1);
    line[len] = '\0';

    char* hash = strchr(line, '#');
    if (hash != nullptr) {
      *hash = '\0';
    }

    char* s = line;
    while (*s == ' ' || *s == '\t' || *s == '\r') {
      ++s;
    }
    if (*s == '\0') {
      continue;
    }

    float fval = 0.0f;
    int ival = 0;
    int typeInt = 0;
    float freq = 0.0f, gain = 0.0f, q = 0.0f;

    if (sscanf(s, "pregain=%f", &fval) == 1) {
      newPreGainDB = clampFloat(fval, -24.0f, 12.0f);
    } else if (sscanf(s, "bypass=%d", &ival) == 1) {
      bypassFlag = (ival != 0);
    } else if (sscanf(s, "band=%d,%f,%f,%f", &typeInt, &freq, &gain, &q) == 4) {
      if (loaded.size() < EQ_MAX_BANDS) {
        loaded.push_back(makeBand(static_cast<EqFilterType>(typeInt), freq, gain, q, srSnapshot));
      }
    }
  }
  file.close();

  float linear = dbToLinear(newPreGainDB);
  portENTER_CRITICAL(&eqMux);
  masterPreGainDB = newPreGainDB;
  stagedPreGainLinear = linear;
  stagedBypass = bypassFlag;
  eqBands.swap(loaded);
  ++configVersion;
  portEXIT_CRITICAL(&eqMux);
  return true;
}

bool saveEQConfig() {
  std::vector<BiquadEQ> copyBands;
  copyBands.reserve(EQ_MAX_BANDS);
  float preDB = 0.0f;
  bool bypass = false;

  portENTER_CRITICAL(&eqMux);
  preDB = masterPreGainDB;
  bypass = stagedBypass;
  copyBands = eqBands;
  portEXIT_CRITICAL(&eqMux);

  File file = LittleFS.open(EQ_CONFIG_PATH, "w");
  if (!file) {
    return false;
  }

  file.println("# ESP32 Parametric EQ Configuration");
  file.printf("pregain=%.2f\n", preDB);
  if (bypass) {
    file.println("bypass=1");
  }
  file.println("# Format: band=<type>,<freq_hz>,<gain_db>,<q>");
  file.println("# Types: 0=LOW_SHELF, 1=PEAKING, 2=HIGH_SHELF");
  for (const auto& b : copyBands) {
    file.printf("band=%u,%.2f,%.2f,%.3f\n",
                static_cast<unsigned>(b.type),
                b.freq,
                b.gainDB,
                b.q);
  }
  file.flush();
  file.close();
  return true;
}

void setEqSampleRate(uint16_t rate) {
  if (rate < 8000) {
    return;
  }
  std::vector<BiquadEQ> updated;
  updated.reserve(EQ_MAX_BANDS);

  portENTER_CRITICAL(&eqMux);
  if (eqSampleRate == rate) {
    portEXIT_CRITICAL(&eqMux);
    return;
  }
  updated = eqBands;
  portEXIT_CRITICAL(&eqMux);

  for (auto& b : updated) {
    computeBiquadCoefficients(b, rate);
  }

  portENTER_CRITICAL(&eqMux);
  eqSampleRate = rate;
  eqBands.swap(updated);
  ++configVersion;
  portEXIT_CRITICAL(&eqMux);
}

void processEqAudio(const uint8_t* data, uint32_t len) {
  if (data == nullptr || len < 4) {
    return;
  }

  syncDspSnapshotIfNeeded();

  if (dspBypass || (dspBands.empty() && fabsf(dspPreGainLinear - 1.0f) < 1e-5f)) {
    return;
  }

  int16_t* samples = reinterpret_cast<int16_t*>(const_cast<uint8_t*>(data));
  const uint32_t frameCount = len / 4;
  const size_t bandCount = dspBands.size();
  const float preGain = dspPreGainLinear;

  for (uint32_t i = 0; i < frameCount; ++i) {
    float xL = static_cast<float>(samples[i * 2]) * preGain;
    float xR = static_cast<float>(samples[i * 2 + 1]) * preGain;

    for (size_t k = 0; k < bandCount; ++k) {
      BiquadEQ& b = dspBands[k];
      const float yL = b.b0 * xL + b.b1 * b.x1L + b.b2 * b.x2L - b.a1 * b.y1L - b.a2 * b.y2L;
      b.x2L = b.x1L;
      b.x1L = xL;
      b.y2L = b.y1L;
      b.y1L = yL;
      xL = yL;

      const float yR = b.b0 * xR + b.b1 * b.x1R + b.b2 * b.x2R - b.a1 * b.y1R - b.a2 * b.y2R;
      b.x2R = b.x1R;
      b.x1R = xR;
      b.y2R = b.y1R;
      b.y1R = yR;
      xR = yR;
    }

    int32_t outL = static_cast<int32_t>(lroundf(xL));
    int32_t outR = static_cast<int32_t>(lroundf(xR));
    if (outL > 32767) outL = 32767;
    else if (outL < -32768) outL = -32768;
    if (outR > 32767) outR = 32767;
    else if (outR < -32768) outR = -32768;

    samples[i * 2]     = static_cast<int16_t>(outL);
    samples[i * 2 + 1] = static_cast<int16_t>(outR);
  }
}

bool addEQBand(EqFilterType type, float freq, float gainDB, float q) {
  portENTER_CRITICAL(&eqMux);
  if (eqBands.size() >= EQ_MAX_BANDS) {
    portEXIT_CRITICAL(&eqMux);
    return false;
  }
  uint32_t sr = eqSampleRate;
  portEXIT_CRITICAL(&eqMux);

  BiquadEQ b = makeBand(type, freq, gainDB, q, sr);

  portENTER_CRITICAL(&eqMux);
  if (eqBands.size() >= EQ_MAX_BANDS) {
    portEXIT_CRITICAL(&eqMux);
    return false;
  }
  eqBands.push_back(b);
  ++configVersion;
  portEXIT_CRITICAL(&eqMux);
  return true;
}

bool updateEQBand(size_t index, EqFilterType type, float freq, float gainDB, float q) {
  portENTER_CRITICAL(&eqMux);
  if (index >= eqBands.size()) {
    portEXIT_CRITICAL(&eqMux);
    return false;
  }
  uint32_t sr = eqSampleRate;
  portEXIT_CRITICAL(&eqMux);

  BiquadEQ b = makeBand(type, freq, gainDB, q, sr);

  portENTER_CRITICAL(&eqMux);
  if (index >= eqBands.size()) {
    portEXIT_CRITICAL(&eqMux);
    return false;
  }
  eqBands[index] = b;
  ++configVersion;
  portEXIT_CRITICAL(&eqMux);
  return true;
}

bool removeEQBand(size_t index) {
  portENTER_CRITICAL(&eqMux);
  if (index >= eqBands.size()) {
    portEXIT_CRITICAL(&eqMux);
    return false;
  }
  eqBands.erase(eqBands.begin() + index);
  ++configVersion;
  portEXIT_CRITICAL(&eqMux);
  return true;
}

void clearEQBands() {
  portENTER_CRITICAL(&eqMux);
  eqBands.clear();
  ++configVersion;
  portEXIT_CRITICAL(&eqMux);
}

void setEqPreGain(float gainDB) {
  float clamped = clampFloat(gainDB, -24.0f, 12.0f);
  float linear = dbToLinear(clamped);
  portENTER_CRITICAL(&eqMux);
  masterPreGainDB = clamped;
  stagedPreGainLinear = linear;
  ++configVersion;
  portEXIT_CRITICAL(&eqMux);
}

float getEqPreGain() {
  portENTER_CRITICAL(&eqMux);
  float v = masterPreGainDB;
  portEXIT_CRITICAL(&eqMux);
  return v;
}

void setEqBypass(bool bypass) {
  portENTER_CRITICAL(&eqMux);
  stagedBypass = bypass;
  ++configVersion;
  portEXIT_CRITICAL(&eqMux);
}

bool isEqBypassed() {
  portENTER_CRITICAL(&eqMux);
  bool b = stagedBypass;
  portEXIT_CRITICAL(&eqMux);
  return b;
}

size_t getEqBandCount() {
  portENTER_CRITICAL(&eqMux);
  size_t c = eqBands.size();
  portEXIT_CRITICAL(&eqMux);
  return c;
}

void pollSerialEqCli() {
  while (Serial.available() > 0) {
    char ch = static_cast<char>(Serial.read());
    if (ch == '\n' || ch == '\r') {
      if (serialLen > 0) {
        serialLine[serialLen] = '\0';
        handleSerialCliLine(serialLine);
        serialLen = 0;
      }
    } else if (serialLen < sizeof(serialLine) - 1) {
      serialLine[serialLen++] = ch;
    }
  }
}
