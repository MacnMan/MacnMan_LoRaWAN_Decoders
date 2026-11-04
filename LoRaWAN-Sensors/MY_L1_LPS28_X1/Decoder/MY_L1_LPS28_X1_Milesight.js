// ===================================================================
// MY_L1_LPS28_X1 — LPS28DFW Pressure, Liquid Level & Temperature LoRaWAN node
// Milesight gateway built-in NS codec (ChirpStack v3 style: Decode / Encode)
//
// Milesight's embedded network server (UG63/UG65/UG67) is ChirpStack
// v3 based, so it uses the v3 codec entry points:
//     function Decode(fPort, bytes)  -> returns the decoded object
//     function Encode(fPort, obj)    -> returns an array of bytes
// There is no { data: ... } wrapper, no warnings channel, and no
// decodeDownlink() hook in this format.
//
// WHERE TO PASTE:  Network Server -> Profiles -> <device profile> ->
// Payload Codec = "Custom". Paste this WHOLE file into BOTH the
// decoder box and the encoder box — each box runs in its own scope,
// and unused functions are ignored, so whole-file paste is safe and
// keeps the helpers available where they are needed.
//
// (If your gateway's codec template shows decodeUplink(input) instead
//  of Decode(fPort, bytes), that firmware is v4-style — use the
//  original ChirpStack v4 codec unchanged.)
//
// Byte layouts and the decoded JSON structure (deviceInfo/sensorInfo,
// UTC + IST timestamps) are identical to the ChirpStack v4 codec.
//
// UPLINK ports:   0x02 heartbeat, 0x03 multi-sample, 0x04 trigger, 0x05 boot,
//                 0x10-0x15, 0x18 config-ACK (echo of applied downlink)
// DOWNLINK ports: 16 TXinterval, 17 ADR, 18 MsgType, 19 MSGINFO,
//                 20 TrigCfg(+enable), 21 SampCfg(+enable), 24 NewBattery(0x64)
//   MSGINFO takes "sf" 7..12 (raw on the wire; firmware converts SF<->DR).
// Values on the wire (2 bytes, big-endian):
//   pressure    hPa x 10,   unsigned (e.g. 0x266D = 9837 -> 983.7 hPa)
//   level       cm  x 10,   unsigned (e.g. 0x01F7 = 503  -> 50.3 cm)
//   temperature degC x 100, signed   (e.g. 0x0A02 = 2562 -> 25.62 C)
// trigger param:  0 = pressure, 1 = level, 2 = temperature
// sampling param: 0 = pressure, 1 = level, 2 = both (pressure + level),
//                 3 = temperature
// Units in the decoded JSON: pressure hPa, level cm, temperature °C.
// Heartbeat and sampling carry them in sensorInfo.units, triggers in
// sensorInfo.unit.
// Adds both UTC and IST (+5:30) timestamps on uplinks.
// ===================================================================

var IST_OFFSET = 19800;   // +5:30 in seconds

// ---- helpers ----------------------------------------------------
function u32(b, i) {                         // big-endian uint32
  return ((b[i] << 24) | (b[i+1] << 16) | (b[i+2] << 8) | b[i+3]) >>> 0;
}
function u16(b, i) {                          // big-endian uint16
  return (b[i] << 8) | b[i+1];
}
function pad(n) { return ("0" + n).slice(-2); }

function s16(b, i) {                          // big-endian signed int16
  var v = (b[i] << 8) | b[i+1];
  return (v & 0x8000) ? v - 0x10000 : v;
}

// Pressure and level: raw uint16 x10 -> value (e.g. 9837 -> 983.7)
function val1(b, i) {
  return u16(b, i) / 10;
}
// Temperature: raw int16 x100 -> degC (e.g. 2562 -> 25.62)
function temperature(b, i) {
  return s16(b, i) / 100;
}
// Trigger value/min/max: scale depends on the trigger's param
function paramValue(param, b, i) {
  return (param === 2) ? temperature(b, i) : val1(b, i);
}
function paramName(param) {                  // trigger param
  return (param === 0) ? "pressure" :
         (param === 1) ? "level" : "temperature";
}
function paramUnit(param) {                  // unit of a trigger param
  return (param === 0) ? "hPa" :
         (param === 1) ? "cm" : "°C";
}
// Units of the values a frame carries (heartbeat / sampling)
function unitsFor(withPressure, withLevel, withTemp) {
  var u = {};
  if (withPressure) u.pressure    = "hPa";
  if (withLevel)    u.level       = "cm";
  if (withTemp)     u.temperature = "°C";
  return u;
}
function sampName(param) {                   // sampling param
  return (param === 0) ? "pressure" :
         (param === 1) ? "level" :
         (param === 3) ? "temperature" : "both";
}

// Build an ISO-like string with explicit offset suffix.
function isoString(unixSec, offsetSec) {
  var d = new Date((unixSec + offsetSec) * 1000);
  var s = d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" +
          pad(d.getUTCDate()) + "T" + pad(d.getUTCHours()) + ":" +
          pad(d.getUTCMinutes()) + ":" + pad(d.getUTCSeconds());
  return offsetSec === 0 ? s + "Z" : s + "+05:30";
}

// Build a deviceInfo object with the time fields + battery + fPort.
function buildDeviceInfo(fPort, battery, unixUTC) {
  return {
    fPort:   fPort,
    battery: battery,
    unixUTC: unixUTC,
    timeUTC: isoString(unixUTC, 0),
    timeIST: isoString(unixUTC, IST_OFFSET)
  };
}

// ===================================================================
// UPLINK DECODER  (Milesight / ChirpStack v3 entry point)
// Returns the decoded object directly — no { data: ... } wrapper.
// ===================================================================
function Decode(fPort, bytes) {
  var b = bytes;
  var data = {};

  // ============ PORT 0x05 : BOOT UPLINK #1 (device info) ============
  if (fPort === 0x05) {
    data.type = "boot";
    data.deviceInfo = buildDeviceInfo(fPort, null, u32(b, 6));   // UTC at byte 6
    delete data.deviceInfo.battery;                              // boot has no battery reading
    data.deviceInfo["Firmware Version"] = b[0] + "." + b[1] + "." + b[2];   // "1.0.0"
    data.deviceInfo["Hardware Version"] = b[3] + "." + b[4] + "." + b[5];   // "2.0.0"
    return data;
  }

  // ====== PORT 0x18 : NEW-BATTERY ACK (reply to the FPort 24 downlink) ======
  // One byte: the battery % now stored - 100 right after the reset.
  if (fPort === 0x18) {
    data.type = "config_ack";
    data.configAck = { appliedPort: fPort, feature: "battery_reset", battery: b[0] };
    return data;
  }

  // ====== PORTS 0x10..0x15 : CONFIG ACK (echo of applied downlink) ======
  // Device re-sends on the SAME port the downlink used, echoing the values
  // now stored in EEPROM, then battery %. Numeric fields are shown as
  // human-readable strings (ON/OFF, CONFIRMED/..., ENABLED/...).
  if (fPort >= 0x10 && fPort <= 0x15) {
    var ack = { appliedPort: fPort };

    if (fPort === 0x10) {                    // interval u32 + batt
      ack.feature  = "tx_interval";
      ack.interval = u32(b, 0);
      ack.battery  = b[4];

    } else if (fPort === 0x11) {             // adr + batt
      ack.feature = "adr";
      ack.adr     = (b[0] === 1) ? "ON" : "OFF";
      ack.battery = b[1];

    } else if (fPort === 0x12) {             // msgtype + batt
      ack.feature = "msg_type";
      ack.msgtype = (b[0] === 1) ? "CONFIRMED" : "UNCONFIRMED";
      ack.battery = b[1];

    } else if (fPort === 0x13) {             // adr, SF, msgtype + batt
      ack.feature = "msg_info";
      ack.adr     = (b[0] === 1) ? "ON" : "OFF";
      ack.sf      = b[1];                    // firmware echoes SF directly (7..12)
      ack.msgtype = (b[2] === 1) ? "CONFIRMED" : "UNCONFIRMED";
      ack.battery = b[3];

    } else if (fPort === 0x14) {             // trig,param,min,max,ct,en + batt
      ack.feature   = "trigger";
      ack.trig      = b[0];
      ack.param     = paramName(b[1]);
      ack.min       = paramValue(b[1], b, 2);   // hPa / cm x10, degC x100
      ack.max       = paramValue(b[1], b, 4);
      ack.unit      = paramUnit(b[1]);
      ack.checktime = u16(b, 6);
      ack.enable    = (b[8] === 1) ? "ENABLED" : "DISABLED";
      ack.battery   = b[9];

    } else {                                 // 0x15 param,count,en + batt
      ack.feature = "sampling";
      ack.param   = sampName(b[0]);
      ack.count   = b[1];
      ack.enable  = (b[2] === 1) ? "ENABLED" : "DISABLED";
      ack.battery = b[3];
    }

    data.type = "config_ack";
    data.configAck = ack;
    return data;
  }

  // ============ PORT 0x04 : TRIGGER ALARM / CLEAR (14 bytes, no header) ============
  // [0]trigNum [1]param [2]event
  // [3-4]value [5-6]min [7-8]max [9]battery [10-13]UTC
  if (fPort === 0x04) {
    data.type = "trigger";

    // --- device info ---
    data.deviceInfo = buildDeviceInfo(fPort, b[9], u32(b, 10));
    data.deviceInfo.trigNum = b[0];                        // 1 or 2
    data.deviceInfo.event   = (b[2] === 1) ? "ALARM" : "CLEAR";

    // --- sensor info ---
    data.sensorInfo = {
      param: paramName(b[1]),
      value: paramValue(b[1], b, 3),
      min:   paramValue(b[1], b, 5),
      max:   paramValue(b[1], b, 7),
      unit:  paramUnit(b[1])                 // "hPa", "cm" or "°C"
    };
    return data;
  }

  // ============ PORT 0x02 : SINGLE READING (heartbeat, 12 bytes) ============
  // [0]error [1-2]pressure [3-4]level [5-6]temperature [7]battery [8-11]UTC
  if (fPort === 0x02) {
    var error = (b[0] === 1);
    data.type = "heartbeat";

    // --- device info ---
    data.deviceInfo = buildDeviceInfo(fPort, b[7], u32(b, 8));

    // --- sensor info ---
    data.sensorInfo = {
      pressure:    error ? "error" : val1(b, 1),
      level:       error ? "error" : val1(b, 3),
      temperature: error ? "error" : temperature(b, 5),
      units:       unitsFor(true, true, true)   // hPa, cm, °C
    };
    return data;
  }

  // ============ PORT 0x03 : MULTI-SAMPLE BATCH (variable width) ============
  // [0]count [1]param, then count samples (pressure and / or level,
  // pressure first when both, or temperature), then [battery] [UTC 4B]
  if (fPort === 0x03) {
    data.type = "sampling";

    var count = b[0];
    var param = b[1];                        // 0=pressure, 1=level, 2=both, 3=temp

    // walk the sample block first to locate battery + UTC at the end
    var samples = [];
    var idx = 2;
    for (var n = 0; n < count; n++) {
      var sObj = {};
      if (param === 3) {
        sObj.temperature = temperature(b, idx);  idx += 2;
        samples.push(sObj);
        continue;
      }
      if (param !== 1) {
        sObj.pressure = val1(b, idx);  idx += 2;
      }
      if (param !== 0) {
        sObj.level    = val1(b, idx);  idx += 2;
      }
      samples.push(sObj);
    }
    var battery = b[idx];     idx += 1;      // battery after sample block
    var unixUTC = u32(b, idx);               // one UTC stamp for the batch

    // --- device info ---
    data.deviceInfo = buildDeviceInfo(fPort, battery, unixUTC);

    // --- sensor info ---
    data.sensorInfo = {
      param:   sampName(param),
      count:   count,
      units:   unitsFor(param === 0 || param === 2, param === 1 || param === 2,
                        param === 3),
      samples: samples
    };
    return data;
  }

  // ============ Unknown port ============
  // v3 format has no separate "warnings" channel — embed it in the object.
  data.fPort = fPort;
  data.warning = "Unknown fPort " + fPort;
  return data;
}

// ===================================================================
// DOWNLINK ENCODER  (Milesight / ChirpStack v3 entry point)
// JSON -> bare byte array (no { bytes, fPort } wrapper).
//   16 TXinterval, 17 ADR, 18 MsgType, 19 MSGINFO(adr+sf+msgtype),
//   20 TrigCfg(+enable), 21 SampCfg(+enable), 24 NewBattery(0x64)
//   MSGINFO takes "sf" 7..12, sent RAW on the wire. The firmware converts
//   SF<->DR (downlink path only); the codec does no rate math.
//   TrigCfg param 0 = pressure (hPa), 1 = level (cm), 2 = temperature (degC);
//   min/max in real units, sent x10 (pressure, level) or x100 (temperature).
//   SampCfg param: 0 pressure, 1 level, 2 both, 3 temperature.
// ===================================================================
function Encode(fPort, obj) {
  var d = obj || {};
  // Encode() gets the queue fPort reliably (v3); "port" in the JSON
  // is only a fallback for the ChirpStack JSON bodies.
  var fport = (fPort !== undefined && fPort !== null && fPort !== 0)
              ? fPort
              : d.port;
  var bytes = [];

  switch (fport) {
    case 16: // TX interval (seconds, 60..86400)
      var s = d.interval >>> 0;
      bytes = [(s>>24)&0xFF, (s>>16)&0xFF, (s>>8)&0xFF, s&0xFF];
      break;

    case 17: // ADR (0/1)
      bytes = [d.adr & 0x01];
      break;

    case 18: // Msg type (0=unconf,1=conf)
      bytes = [d.msgtype & 0x01];
      break;

    case 19: // MSGINFO: adr, SF(7..12), msgtype   (SF sent raw; firmware converts to DR)
      var sfv;
      if (d.sf !== undefined) {
        sfv = d.sf & 0xFF;
      } else {
        sfv = 12 - (d.dr & 0xFF);            // fallback if caller still sends dr
      }
      if (sfv < 7)  sfv = 7;
      if (sfv > 12) sfv = 12;                // clamp to valid IN865 SF range
      bytes = [d.adr & 0x01, sfv & 0xFF, d.msgtype & 0x01];
      break;

    case 20: // Trigger config: trig,param,min,max,checktime,enable
      var scale = ((d.param & 0xFF) === 2) ? 100 : 10;  // temp x100, else x10
      var mn = Math.round(d.min * scale);
      var mx = Math.round(d.max * scale);
      var ct = d.checktime >>> 0;
      bytes = [
        d.trig & 0xFF, d.param & 0xFF,
        (mn>>8)&0xFF, mn&0xFF,
        (mx>>8)&0xFF, mx&0xFF,
        (ct>>8)&0xFF, ct&0xFF,
        d.enable & 0x01
      ];
      break;

    case 21: // Sampling config: param, count, enable
      bytes = [d.param & 0xFF, d.count & 0xFF, d.enable & 0x01];
      break;

    case 24: // New battery: battery level back to 100 % (payload 0x64 only)
      if (d.battery !== undefined && d.battery !== 100) {
        return [];                             // only 0x64 is accepted
      }
      bytes = [0x64];
      break;

    default:
      bytes = [];                            // unknown port -> send nothing
      break;
  }
  return bytes;
}

// -------------------------------------------------------------------
// MANUAL DOWNLINK CHEAT-SHEET (raw HEX for "Send Data to Device"):
//   fPort 16  TX interval 900 s ................... 00000384
//   fPort 17  ADR ON .............................. 01
//   fPort 18  CONFIRMED uplinks ................... 01
//   fPort 19  ADR=OFF, SF9, CONFIRMED ............. 000901
//   fPort 20  T1, pressure, 950.0..1010.0 hPa,
//             checktime 60 s, ENABLED ............. 0100251C2774003C01
//   fPort 20  T2, level, 10.0..150.0 cm,
//             checktime 60 s, ENABLED ............. 0201006405DC003C01
//   fPort 20  T2, temperature, -10.00..40.00 C,
//             checktime 30 s, ENABLED ............. 0202FC180FA0001E01
//   fPort 21  level, 6 samples, ENABLED ........... 010601
//   fPort 21  both (pressure + level), 6 samples .. 020601
//   fPort 21  temperature, 6 samples, ENABLED ..... 030601
//   fPort 24  new battery -> 100 % ................ 64
// -------------------------------------------------------------------
