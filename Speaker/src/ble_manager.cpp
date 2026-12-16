#include "ble_manager.h"
#include "button_manager.h"
#include "eq_manager.h"
#include <BLE.h>
#include <FS.h>
#include <LittleFS.h>
#include <algorithm>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

namespace {

constexpr const char* SVC_FILE_UUID      = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
constexpr const char* CHR_FILE_META_UUID = "6e400002-b5a3-f393-e0a9-e50e24dcca9e";
constexpr const char* CHR_FILE_DATA_UUID = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";
constexpr const char* CHR_FILE_READ_UUID = "6e400004-b5a3-f393-e0a9-e50e24dcca9e";

constexpr const char* SVC_TRIG_UUID      = "6e400010-b5a3-f393-e0a9-e50e24dcca9e";
constexpr const char* CHR_TRIG_CMD_UUID  = "6e400011-b5a3-f393-e0a9-e50e24dcca9e";

constexpr const char* SVC_INFO_UUID      = "6e400020-b5a3-f393-e0a9-e50e24dcca9e";
constexpr const char* CHR_INFO_DATA_UUID = "6e400021-b5a3-f393-e0a9-e50e24dcca9e";

BluetoothA2DPSink* a2dp = nullptr;
BLEServer ble_server;
BLECharacteristic meta_chr;
BLECharacteristic read_chr;
BLECharacteristic info_chr;
bool ble_ready = false;
volatile bool ble_client_connected = false;
volatile bool info_dirty = true;
volatile bool info_force = false;
uint32_t last_info_push_ms = 0;

char track_title[64]  = "Unknown";
char track_artist[64] = "Unknown";

struct FileTransferState {
  bool active = false;
  bool delete_only = false;
  char path[64] = {0};
  size_t expected_bytes = 0;
  size_t written_bytes = 0;
  File upload_file;
} ft;

struct FileDownloadState {
  bool active = false;
  bool is_mem = false;
  bool meta_sent = false;
  char path[64] = {0};
  size_t expected_bytes = 0;
  size_t sent_bytes = 0;
  File download_file;
  std::string mem_payload;
  uint8_t chunk_buf[240] = {0};
  size_t chunk_len = 0;
} dl;

constexpr size_t STAGING_CAP = 8192;
constexpr size_t DRAIN_CHUNK = 512;
uint8_t staging_buf[STAGING_CAP];
size_t staging_head = 0;
size_t staging_tail = 0;
size_t staging_len = 0;
portMUX_TYPE ble_mux = portMUX_INITIALIZER_UNLOCKED;

constexpr size_t CMD_QUEUE_CAP = 8;
char cmd_queue[CMD_QUEUE_CAP][96] = {{0}};
size_t cmd_head = 0;
size_t cmd_tail = 0;
size_t cmd_count = 0;

char pending_meta[96] = {0};
volatile bool has_pending_meta = false;

void sanitizeAndStorePath(const char* raw_path, char* out_path, size_t out_len) {
  if (raw_path[0] == '/') {
    snprintf(out_path, out_len, "%s", raw_path);
  } else {
    snprintf(out_path, out_len, "/%s", raw_path);
  }
}

void pushInfoPayload() {
  if (!ble_ready || !info_chr) {
    return;
  }

  bool connected = (a2dp != nullptr) && a2dp->is_connected();
  bool playing = connected && isPlaybackActive();
  uint8_t vol = getAvrcpVolume();

  char title_copy[64];
  char artist_copy[64];
  portENTER_CRITICAL(&ble_mux);
  memcpy(title_copy, track_title, sizeof(title_copy));
  memcpy(artist_copy, track_artist, sizeof(artist_copy));
  info_dirty = false;
  info_force = false;
  portEXIT_CRITICAL(&ble_mux);

  char payload[256];
  snprintf(payload, sizeof(payload),
           "{\"connected\":%s,\"playing\":%s,\"vol\":%u,\"title\":\"%s\",\"artist\":\"%s\",\"heap\":%u,\"eqBypass\":%s}",
           connected ? "true" : "false",
           playing ? "true" : "false",
           static_cast<unsigned>(vol),
           title_copy,
           artist_copy,
           static_cast<unsigned>(ESP.getFreeHeap()),
           isEqBypassed() ? "true" : "false");

  info_chr.setValue(reinterpret_cast<const uint8_t*>(payload), strlen(payload));
  if (ble_client_connected && info_chr.getSubscribedCount() > 0) {
    info_chr.notify();
  }
  last_info_push_ms = millis();
}

void saveBtNameToLittleFS(const char* new_name) {
  if (new_name == nullptr || new_name[0] == '\0') {
    return;
  }
  File f = LittleFS.open(BT_NAME_CONFIG_PATH, "w");
  if (f) {
    f.print(new_name);
    f.close();
  }
}

void handleCommand(const char* cmd_raw) {
  while (*cmd_raw == ' ' || *cmd_raw == '\r' || *cmd_raw == '\n') {
    ++cmd_raw;
  }
  if (*cmd_raw == '\0') {
    return;
  }

  if (strcasecmp(cmd_raw, "PLAY_PAUSE") == 0) {
    executeButtonAction(ButtonAction::PLAY_PAUSE);
  } else if (strcasecmp(cmd_raw, "PLAY") == 0) {
    executeButtonAction(ButtonAction::PLAY);
  } else if (strcasecmp(cmd_raw, "PAUSE") == 0) {
    executeButtonAction(ButtonAction::PAUSE);
  } else if (strcasecmp(cmd_raw, "NEXT") == 0 || strcasecmp(cmd_raw, "NEXT_TRACK") == 0) {
    executeButtonAction(ButtonAction::NEXT_TRACK);
  } else if (strcasecmp(cmd_raw, "PREV") == 0 || strcasecmp(cmd_raw, "PREV_TRACK") == 0) {
    executeButtonAction(ButtonAction::PREV_TRACK);
  } else if (strcasecmp(cmd_raw, "VOL_UP") == 0 || strcasecmp(cmd_raw, "VOLUME_UP") == 0) {
    executeButtonAction(ButtonAction::VOLUME_UP);
  } else if (strcasecmp(cmd_raw, "VOL_DOWN") == 0 || strcasecmp(cmd_raw, "VOLUME_DOWN") == 0) {
    executeButtonAction(ButtonAction::VOLUME_DOWN);
  } else if (strncasecmp(cmd_raw, "VOL:", 4) == 0) {
    setAvrcpVolume(atoi(cmd_raw + 4));
  } else if (strcasecmp(cmd_raw, "DISCONNECT") == 0) {
    executeButtonAction(ButtonAction::DISCONNECT);
  } else if (strcasecmp(cmd_raw, "RELOAD_BUTTONS") == 0 || strcasecmp(cmd_raw, "INIT_BUTTONS") == 0) {
    reloadButtonManager();
  } else if (strncasecmp(cmd_raw, "SET_BT_NAME:", 12) == 0) {
    saveBtNameToLittleFS(cmd_raw + 12);
  } else if (strncasecmp(cmd_raw, "EQ_PREGAIN:", 11) == 0) {
    setEqPreGain(static_cast<float>(atof(cmd_raw + 11)));
  } else if (strncasecmp(cmd_raw, "EQ_BYPASS:", 10) == 0) {
    setEqBypass(atoi(cmd_raw + 10) != 0);
  } else if (strncasecmp(cmd_raw, "EQ_SET:", 7) == 0) {
    unsigned idx = 0;
    int typeInt = 1;
    float freq = 1000.0f, gain = 0.0f, q = 1.0f;
    if (sscanf(cmd_raw + 7, "%u,%d,%f,%f,%f", &idx, &typeInt, &freq, &gain, &q) == 5) {
      updateEQBand(idx, static_cast<EqFilterType>(typeInt), freq, gain, q);
    }
  } else if (strncasecmp(cmd_raw, "EQ_ADD:", 7) == 0) {
    int typeInt = 1;
    float freq = 1000.0f, gain = 0.0f, q = 1.0f;
    if (sscanf(cmd_raw + 7, "%d,%f,%f,%f", &typeInt, &freq, &gain, &q) == 4) {
      addEQBand(static_cast<EqFilterType>(typeInt), freq, gain, q);
    }
  } else if (strncasecmp(cmd_raw, "EQ_DEL:", 7) == 0) {
    removeEQBand(static_cast<size_t>(atoi(cmd_raw + 7)));
  } else if (strcasecmp(cmd_raw, "EQ_CLEAR") == 0) {
    clearEQBands();
  } else if (strcasecmp(cmd_raw, "SAVE_EQ") == 0) {
    saveEQConfig();
  } else if (strcasecmp(cmd_raw, "RELOAD_EQ") == 0) {
    loadEQConfig();
  } else if (strcasecmp(cmd_raw, "INFO") == 0) {
    notifyBleInfo(true);
  } else if (strcasecmp(cmd_raw, "REBOOT") == 0) {
    delay(100);
    ESP.restart();
  }
  notifyBleInfo(true);
}

void notifyFileMetaMsg(const char* msg) {
  if (!ble_ready || !meta_chr || msg == nullptr) {
    return;
  }
  meta_chr.setValue(reinterpret_cast<const uint8_t*>(msg), strlen(msg));
  if (ble_client_connected && meta_chr.getSubscribedCount() > 0) {
    meta_chr.notify();
  }
}

void resetFileDownload() {
  if (dl.download_file) {
    dl.download_file.close();
  }
  dl.active = false;
  dl.is_mem = false;
  dl.meta_sent = false;
  dl.path[0] = '\0';
  dl.expected_bytes = 0;
  dl.sent_bytes = 0;
  dl.mem_payload.clear();
  dl.chunk_len = 0;
}

void appendJsonEscaped(std::string& dst, const char* s) {
  if (s == nullptr) {
    return;
  }
  for (const char* p = s; *p != '\0'; ++p) {
    if (*p == '"' || *p == '\\') {
      dst.push_back('\\');
    }
    dst.push_back(*p);
  }
}

void startFileListDownload() {
  resetFileDownload();

  dl.mem_payload = "[";
  bool first = true;
  File root = LittleFS.open("/");
  if (root && root.isDirectory()) {
    File entry = root.openNextFile();
    while (entry) {
      if (!entry.isDirectory()) {
        const char* name = entry.name();
        if (!first) {
          dl.mem_payload += ",";
        }
        dl.mem_payload += "{\"path\":\"";
        if (name[0] != '/') {
          dl.mem_payload.push_back('/');
        }
        appendJsonEscaped(dl.mem_payload, name);
        char sz_buf[32];
        snprintf(sz_buf, sizeof(sz_buf), "\",\"size\":%u}", static_cast<unsigned>(entry.size()));
        dl.mem_payload += sz_buf;
        first = false;
      }
      entry.close();
      entry = root.openNextFile();
    }
    root.close();
  }
  dl.mem_payload += "]";

  snprintf(dl.path, sizeof(dl.path), "/__list__");
  dl.is_mem = true;
  dl.expected_bytes = dl.mem_payload.size();
  dl.active = true;
}

void startFileGetDownload(const char* raw_path) {
  resetFileDownload();
  sanitizeAndStorePath(raw_path, dl.path, sizeof(dl.path));

  if (!LittleFS.exists(dl.path)) {
    notifyFileMetaMsg("E:NOT_FOUND");
    return;
  }

  File f = LittleFS.open(dl.path, "r");
  if (!f) {
    notifyFileMetaMsg("E:OPEN_FAIL");
    return;
  }
  if (f.isDirectory()) {
    f.close();
    notifyFileMetaMsg("E:IS_DIR");
    return;
  }

  dl.download_file = f;
  dl.is_mem = false;
  dl.expected_bytes = f.size();
  dl.active = true;
}

void processFileMeta(const char* meta_raw) {
  String val(meta_raw);
  val.trim();
  if (val.isEmpty()) {
    return;
  }

  if (val.equalsIgnoreCase("ABORT")) {
    if (ft.upload_file) {
      ft.upload_file.close();
    }
    ft.active = false;
    ft.delete_only = false;
    resetFileDownload();
    return;
  }

  if (val.equalsIgnoreCase("LIST")) {
    startFileListDownload();
    return;
  }

  if (val.startsWith("GET:") || val.startsWith("get:")) {
    startFileGetDownload(val.c_str() + 4);
    return;
  }

  if (ft.upload_file) {
    ft.upload_file.close();
  }

  ft.active = false;
  ft.delete_only = false;
  ft.written_bytes = 0;
  ft.expected_bytes = 0;

  if (val.startsWith("DEL:") || val.startsWith("del:")) {
    sanitizeAndStorePath(val.c_str() + 4, ft.path, sizeof(ft.path));
    ft.delete_only = true;
    ft.active = true;
    return;
  }

  int pipe = val.indexOf('|');
  if (pipe <= 0) {
    return;
  }
  String path_str = val.substring(0, pipe);
  size_t sz = static_cast<size_t>(strtoul(val.substring(pipe + 1).c_str(), nullptr, 10));
  if (path_str.isEmpty() || sz == 0) {
    return;
  }

  sanitizeAndStorePath(path_str.c_str(), ft.path, sizeof(ft.path));
  ft.expected_bytes = sz;
  ft.active = true;
}

void enqueueFileMeta(const String& val) {
  portENTER_CRITICAL(&ble_mux);
  snprintf(pending_meta, sizeof(pending_meta), "%s", val.c_str());
  has_pending_meta = true;
  // Reset ring buffer here so subsequent data chunks for the new file stage cleanly.
  staging_head = 0;
  staging_tail = 0;
  staging_len = 0;
  portEXIT_CRITICAL(&ble_mux);
}

void appendFileDataBytes(const uint8_t* data, size_t len) {
  if (data == nullptr || len == 0) {
    return;
  }
  portENTER_CRITICAL(&ble_mux);
  size_t space = STAGING_CAP - staging_len;
  size_t copy_len = (len < space) ? len : space;
  if (copy_len > 0) {
    size_t first = STAGING_CAP - staging_tail;
    if (first > copy_len) {
      first = copy_len;
    }
    memcpy(staging_buf + staging_tail, data, first);
    if (copy_len > first) {
      memcpy(staging_buf, data + first, copy_len - first);
    }
    staging_tail = (staging_tail + copy_len) % STAGING_CAP;
    staging_len += copy_len;
  }
  portEXIT_CRITICAL(&ble_mux);
}

void enqueueTriggerCommand(const String& cmd) {
  portENTER_CRITICAL(&ble_mux);
  if (cmd_count < CMD_QUEUE_CAP) {
    snprintf(cmd_queue[cmd_tail], sizeof(cmd_queue[cmd_tail]), "%s", cmd.c_str());
    cmd_tail = (cmd_tail + 1) % CMD_QUEUE_CAP;
    ++cmd_count;
  }
  portEXIT_CRITICAL(&ble_mux);
}

void setupFileService(BLEServer& server) {
  BLEService file_svc = server.createService(SVC_FILE_UUID);

  meta_chr = file_svc.createCharacteristic(
      CHR_FILE_META_UUID,
      BLEProperty::Write | BLEProperty::Read | BLEProperty::Notify,
      BLEPermission::WriteOpen | BLEPermission::ReadOpen);
  meta_chr.onWrite([](BLECharacteristic c, const BLEConnInfo&) {
    enqueueFileMeta(c.getStringValue());
  });

  BLECharacteristic data_chr = file_svc.createCharacteristic(
      CHR_FILE_DATA_UUID,
      BLEProperty::Write | BLEProperty::WriteNR,
      BLEPermission::WriteOpen);
  data_chr.onWrite([](BLECharacteristic c, const BLEConnInfo&) {
    size_t len = 0;
    const uint8_t* raw = c.getValue(&len);
    appendFileDataBytes(raw, len);
  });

  read_chr = file_svc.createCharacteristic(
      CHR_FILE_READ_UUID,
      BLEProperty::Read | BLEProperty::Indicate,
      BLEPermission::ReadOpen);
}

void setupTriggerAndInfoServices(BLEServer& server) {
  BLEService trig_svc = server.createService(SVC_TRIG_UUID);
  BLECharacteristic cmd_chr = trig_svc.createCharacteristic(
      CHR_TRIG_CMD_UUID,
      BLEProperty::Write | BLEProperty::WriteNR,
      BLEPermission::WriteOpen);
  cmd_chr.onWrite([](BLECharacteristic c, const BLEConnInfo&) {
    enqueueTriggerCommand(c.getStringValue());
  });

  BLEService info_svc = server.createService(SVC_INFO_UUID);
  info_chr = info_svc.createCharacteristic(
      CHR_INFO_DATA_UUID,
      BLEProperty::Read | BLEProperty::Notify,
      BLEPermission::ReadOpen);
}

void drainFileTransferInLoop() {
  if (!ft.active) {
    return;
  }

  if (ft.delete_only) {
    LittleFS.remove(ft.path);
    if (strcmp(ft.path, BUTTON_CONFIG_PATH) == 0) {
      reloadButtonManager();
    } else if (strcmp(ft.path, EQ_CONFIG_PATH) == 0) {
      initEqManager();
    }
    ft.active = false;
    ft.delete_only = false;
    notifyBleInfo(true);
    return;
  }

  if (!ft.upload_file) {
    ft.upload_file = LittleFS.open(ft.path, "w");
    if (!ft.upload_file) {
      ft.active = false;
      return;
    }
  }

  uint8_t local_buf[DRAIN_CHUNK];
  while (!has_pending_meta) {
    size_t local_len = 0;
    portENTER_CRITICAL(&ble_mux);
    if (!has_pending_meta && staging_len > 0) {
      local_len = (staging_len < DRAIN_CHUNK) ? staging_len : DRAIN_CHUNK;
      size_t first = STAGING_CAP - staging_head;
      if (first > local_len) {
        first = local_len;
      }
      memcpy(local_buf, staging_buf + staging_head, first);
      if (local_len > first) {
        memcpy(local_buf + first, staging_buf, local_len - first);
      }
      staging_head = (staging_head + local_len) % STAGING_CAP;
      staging_len -= local_len;
    }
    portEXIT_CRITICAL(&ble_mux);

    if (local_len == 0) {
      break;
    }

    size_t w = ft.upload_file.write(local_buf, local_len);
    ft.written_bytes += w;
    if (w < local_len) {
      ft.upload_file.close();
      ft.active = false;
      Serial.printf("LittleFS write error on %s (%u/%u)\n",
                    ft.path,
                    static_cast<unsigned>(ft.written_bytes),
                    static_cast<unsigned>(ft.expected_bytes));
      return;
    }
  }

  if (!has_pending_meta && ft.written_bytes >= ft.expected_bytes) {
    ft.upload_file.flush();
    ft.upload_file.close();
    ft.active = false;
    Serial.printf("BLE upload finished: %s (%u bytes)\n",
                  ft.path,
                  static_cast<unsigned>(ft.written_bytes));
    if (strcmp(ft.path, BUTTON_CONFIG_PATH) == 0) {
      reloadButtonManager();
    } else if (strcmp(ft.path, EQ_CONFIG_PATH) == 0) {
      loadEQConfig();
    }
    notifyBleInfo(true);
  }
}

void drainFileDownloadInLoop() {
  if (!dl.active) {
    return;
  }

  if (!ble_client_connected) {
    resetFileDownload();
    return;
  }

  if (!dl.meta_sent) {
    char meta_msg[32];
    snprintf(meta_msg, sizeof(meta_msg), "M:%u", static_cast<unsigned>(dl.expected_bytes));
    notifyFileMetaMsg(meta_msg);
    dl.meta_sent = true;
    if (dl.expected_bytes == 0) {
      resetFileDownload();
    }
    // Let the client process M:<size> before data indications begin.
    return;
  }

  std::vector<uint16_t> subs = read_chr.getSubscribedConnections();
  if (subs.empty()) {
    return;
  }

  uint16_t peer_mtu = ble_server.getPeerMTU(subs[0]);
  size_t max_chunk = (peer_mtu > 23) ? std::min<size_t>(peer_mtu - 3, sizeof(dl.chunk_buf)) : 20;

  for (int i = 0; i < 4 && dl.active; ++i) {
    if (dl.chunk_len == 0) {
      if (dl.is_mem) {
        size_t avail = (dl.sent_bytes < dl.mem_payload.size())
                           ? (dl.mem_payload.size() - dl.sent_bytes)
                           : 0;
        size_t take = std::min(avail, max_chunk);
        if (take > 0) {
          memcpy(dl.chunk_buf, dl.mem_payload.data() + dl.sent_bytes, take);
        }
        dl.chunk_len = take;
      } else {
        if (!dl.download_file || dl.download_file.available() <= 0) {
          dl.chunk_len = 0;
        } else {
          dl.chunk_len = dl.download_file.read(dl.chunk_buf, max_chunk);
        }
      }

      if (dl.chunk_len == 0) {
        resetFileDownload();
        break;
      }
    }

    BTStatus st = read_chr.indicate(dl.chunk_buf, dl.chunk_len);
    if (st == BTStatus::Busy) {
      break;
    }
    if (!st) {
      notifyFileMetaMsg("E:SEND_FAIL");
      resetFileDownload();
      break;
    }

    dl.sent_bytes += dl.chunk_len;
    dl.chunk_len = 0;
    if (dl.sent_bytes >= dl.expected_bytes) {
      resetFileDownload();
      break;
    }
  }
}

} // namespace

void initBleManager(BluetoothA2DPSink& sink, const char* ble_device_name) {
  if (ble_ready) {
    return;
  }
  a2dp = &sink;

  if (!BLE.begin(ble_device_name)) {
    Serial.println("BLE.begin failed");
    return;
  }
  BLE.setMTU(256);

  ble_server = BLE.createServer();
  if (!ble_server) {
    Serial.println("BLE server creation failed");
    return;
  }

  ble_server.advertiseOnDisconnect(true);

  ble_server.onConnect([](BLEServer, const BLEConnInfo&) {
    ble_client_connected = true;
    notifyBleInfo(true);
  });

  ble_server.onDisconnect([](BLEServer, const BLEConnInfo&, uint8_t) {
    ble_client_connected = false;
  });

  setupFileService(ble_server);
  setupTriggerAndInfoServices(ble_server);

  if (!ble_server.start()) {
    Serial.println("BLE server.start failed");
    return;
  }

  BLEAdvertising adv = BLE.getAdvertising();
//   adv.addServiceUUID(SVC_FILE_UUID);
  adv.addServiceUUID(SVC_TRIG_UUID);
//   adv.addServiceUUID(SVC_INFO_UUID);
  adv.setScanResponse(true);
  adv.start();

  ble_ready = true;
  pushInfoPayload();
}

void updateBleTrackInfo(const char* title, const char* artist) {
  portENTER_CRITICAL(&ble_mux);
  if (title != nullptr && title[0] != '\0') {
    snprintf(track_title, sizeof(track_title), "%s", title);
  }
  if (artist != nullptr && artist[0] != '\0') {
    snprintf(track_artist, sizeof(track_artist), "%s", artist);
  }
  info_dirty = true;
  portEXIT_CRITICAL(&ble_mux);
}

void notifyBleInfo(bool force) {
  if (!ble_ready) {
    return;
  }
  portENTER_CRITICAL(&ble_mux);
  info_dirty = true;
  if (force) {
    info_force = true;
  }
  portEXIT_CRITICAL(&ble_mux);
}

void pollBleManager() {
  if (!ble_ready) {
    return;
  }

  char meta_copy[96] = {0};
  bool run_meta = false;

  portENTER_CRITICAL(&ble_mux);
  if (has_pending_meta) {
    memcpy(meta_copy, pending_meta, sizeof(meta_copy));
    has_pending_meta = false;
    run_meta = true;
  }
  portEXIT_CRITICAL(&ble_mux);

  if (run_meta) {
    processFileMeta(meta_copy);
  }

  for (size_t i = 0; i < CMD_QUEUE_CAP; ++i) {
    char cmd_copy[96] = {0};
    bool run_cmd = false;
    portENTER_CRITICAL(&ble_mux);
    if (cmd_count > 0) {
      memcpy(cmd_copy, cmd_queue[cmd_head], sizeof(cmd_copy));
      cmd_head = (cmd_head + 1) % CMD_QUEUE_CAP;
      --cmd_count;
      run_cmd = true;
    }
    portEXIT_CRITICAL(&ble_mux);
    if (!run_cmd) {
      break;
    }
    handleCommand(cmd_copy);
  }

  drainFileTransferInLoop();
  drainFileDownloadInLoop();

  bool should_push = false;
  uint32_t now = millis();
  portENTER_CRITICAL(&ble_mux);
  if (info_dirty && (info_force || (now - last_info_push_ms) >= 250)) {
    should_push = true;
  }
  portEXIT_CRITICAL(&ble_mux);

  if (should_push) {
    pushInfoPayload();
  }
}