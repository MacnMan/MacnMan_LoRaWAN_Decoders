/**
 * Macnman LoRaWAN payload codec V5.4 - controllers and nodes
 * Macnman Technologies Pvt. Ltd.
 *
 * Milesight gateway file (UG63 / UG65 / UG67, built-in network server) of
 * the MacSet MS-L3-CT-X2 relay controller (8 relays). Paste this WHOLE
 * file into BOTH the decoder box and the encoder box of the payload
 * codec. The gateway's network server is ChirpStack v3 based: it calls
 * Decode(fPort, bytes) and Encode(fPort, obj). Written for an ES5 engine:
 * no DataView or typed arrays. The same codec for ChirpStack v4 is
 * MS_L3_CT_X2_Chirpstack.js, for The Things Stack MS_L3_CT_X2_TTN.js.
 *
 * V5.0  29-Sep-2025  Amol_Sawale
 * V5.1  13-Oct-2026  Controller frames checked against the MacSet
 *                    LPC-ST-X1 firmware. Change list at the end of the file.
 * V5.2  21-Oct-2026  MacSet MS-L5-CT-X1 additions. See the end of the file.
 * V5.3  03-Nov-2026  MacSet MS-L3-CT-X2 (8 relays, 4 analog inputs):
 *                    relays 3-8 in the controller frames and downlinks.
 *                    See the end of the file.
 * V5.4  20-Nov-2026  MacSet MS-L3-CT-X2: schedules for any of the 8 relays (bit
 *                    mask), relays 1-8 in the relay event. See the end of
 *                    the file.
 *       27-Nov-2026  MS-L5-CT-X1 format only (MS-L3-CT-X2 firmware V1.0.0 of 27 Nov 2026):
 *                    the downlink JSON, the bytes and the decoded names are
 *                    those of the MS-L5-CT-X1 codec V5.1, continued for the 8 relays
 *                    and 4 analog channels of this board. See the end of the
 *                    file.
 *       28-Nov-2026  Encoder: every key and value of the JSON is checked. A
 *                    JSON that does not fit is refused with the reason
 *                    (the key and what is allowed). See the end of the
 *                    file.
 *
 * Entry points
 *   Decode(fPort, bytes)   decoder box (uplinks)
 *   Encode(fPort, obj)     encoder box (downlinks): obj is the command
 *                          JSON; its "fPort" (or "port") may be left out,
 *                          then the FPort of the downlink is used. An
 *                          "fPort" that differs from that FPort raises an
 *                          error.
 *   decodeUplink(input), encodeDownlink(input): the ChirpStack v4 / TTN
 *                          entry points, the same as in those files.
 *
 * Uplink frame
 *   [0] frame type   0 boot, 1 periodic data, 2 response, 3 alarm, 4 samples
 *   [1] device type  see DEVICE_TYPES; response frames always carry 2
 *   ...              frame specific, see each decoder below
 *   last 4 bytes     time stamp, seconds (big endian)
 * Controllers send these frames on FPort 2. Their boot and periodic frames
 * carry local time (UTC + 5:30), their response frames carry UTC.
 * Controller response frames: on the FPort of the downlink they answer
 * (5, 6, 8 - 15), unconfirmed; same layout, decoded the same on any FPort.
 * Controller relay event: FPort 4, its own layout, see decodeRelayEvent();
 * time stamp UTC.
 * Controller ADR / message type: the answer to a port 17 / 18 / 19 downlink
 * comes on that same FPort, see decodeSettingEcho().
 *
 * The output keys are the same as in V5.0, spelling included
 * (protocall, responce, SUCCSESS), so existing dashboards keep working.
 */

// =====================================================================
// CONSTANTS
// =====================================================================

var DEVICE_TYPES = {
    0: "RS485_Node",
    1: "Analog_Node",
    2: "RS485_Controller",
    3: "Analog_Controller",
    4: "RS485_Analog_Controller",     // MS-L3-CT-X2: analog inputs and RS485 in one frame
    16: "MacSense_V2.0"
};

// MacSense parameter names, indexed by sensor code.
var SENSOR_FIELD_NAMES = ["level", "temperature", "humidity", "pressure",
    "windspeed", "winddirection", "rainfall", "snowfall", "co2", "pm2.5",
    "levelmm", "levelcm", "levelm3"];

// =====================================================================
// ENTRY POINTS
// =====================================================================

function decodeUplink(input) {
    return {
        data: {
            Payload: Decoder(input.bytes, input.fPort)
        },
        warnings: [],
        errors: []
    };
}

// Milesight / ChirpStack v3 decoder box.
function Decode(fPort, bytes) {
    return {
        Payload: Decoder(bytes, fPort)
    };
}

// Milesight / ChirpStack v3 encoder box: the command JSON in, the downlink
// bytes out. The JSON may leave out its port: the downlink's FPort is used.
function Encode(fPort, obj) {
    var data = {};
    for (var key in obj) {
        if (Object.prototype.hasOwnProperty.call(obj, key)) {
            data[key] = obj[key];
        }
    }
    var port = pick(data.fPort, data.port);
    if (port === undefined) {
        data.fPort = fPort;
    } else if (Number(port) !== Number(fPort)) {
        throw new Error("JSON fPort " + port + " does not match FPort " + fPort);
    }
    return encodeDownlink({ data: data }).bytes;
}

// =====================================================================
// BYTE HELPERS (all multi-byte values are big endian)
// =====================================================================

// One byte as two hex digits, for example 0x0A -> "0a".
function str_pad(byte) {
    var hex = byte.toString(16);
    return (hex.length < 2 ? "0" : "") + hex;
}

function readUint16(bytes, i) {
    return ((bytes[i] << 8) | bytes[i + 1]) >>> 0;
}

function readInt16(bytes, i) {
    var value = readUint16(bytes, i);
    return (value & 0x8000) ? value - 0x10000 : value;
}

function readUint32(bytes, i) {
    return ((bytes[i] << 24) | (bytes[i + 1] << 16) |
        (bytes[i + 2] << 8) | bytes[i + 3]) >>> 0;
}

// Time stamp in the last 4 bytes of a frame.
function readTimestamp(bytes) {
    return readUint32(bytes, bytes.length - 4);
}

function isController(deviceType) {
    return deviceType === 2 || deviceType === 3 || deviceType === 4;
}

// 32-bit IEEE 754 float from its 4 bytes, most significant byte first.
// Plain arithmetic instead of DataView, so it also runs on ES5 engines
// (the Milesight gateway); the result is the same as DataView's.
function floatFromBytes(b0, b1, b2, b3) {
    var bits = ((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0;
    var sign = (bits >>> 31) ? -1 : 1;
    var exponent = (bits >>> 23) & 0xFF;
    var fraction = bits & 0x7FFFFF;
    if (exponent === 0xFF) {
        return fraction ? NaN : sign * Infinity;
    }
    if (exponent === 0) { // zero and subnormal numbers
        return sign * fraction * Math.pow(2, -149);
    }
    return sign * (fraction + 0x800000) * Math.pow(2, exponent - 150);
}

// 32-bit float from 4 bytes. isMsb 1: ABCD order, 0: CDAB (word swapped).
function GetFloat(dataBytes, isMsb) {
    var b = dataBytes;
    if (isMsb) {
        return floatFromBytes(b[0], b[1], b[2], b[3]);
    }
    return floatFromBytes(b[2], b[3], b[0], b[1]);
}

// Signed 32-bit integer from 4 bytes. isMsb 1: ABCD order, 0: CDAB.
function GetLongInt(dataBytes, isMsb) {
    var b = dataBytes;
    if (isMsb) {
        return (b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3];
    }
    return (b[2] << 24) | (b[3] << 16) | (b[0] << 8) | b[1];
}

// 32-bit float from 4 bytes in plain byte order (MacSense frames). As with
// DataView, fewer than 4 bytes is an error.
function GetFloatFromBytes(byteArray, isLittleEndian) {
    var b = byteArray;
    if (isLittleEndian === undefined) {
        isLittleEndian = 1;
    }
    if (b.length < 4) {
        throw new RangeError("GetFloatFromBytes: fewer than 4 bytes");
    }
    if (isLittleEndian === 1) {
        return floatFromBytes(b[3], b[2], b[1], b[0]);
    }
    return floatFromBytes(b[0], b[1], b[2], b[3]);
}

// Local test helper: "0102ff" -> [1, 2, 255].
function hexToBytes(hex) {
    var bytes = [];
    for (var c = 0; c < hex.length; c += 2) {
        bytes.push(parseInt(hex.substr(c, 2), 16));
    }
    return bytes;
}

// =====================================================================
// MAIN DECODER
// =====================================================================

function Decoder(bytes, port) {
    var decode = {};
    if (!bytes || bytes.length < 2) {
        return decode;
    }
    if (Number(port) === 4) { // controller relay event, own layout
        decode.relayEvent = decodeRelayEvent(bytes);
        return decode;
    }
    if (Number(port) === 3 && isPlainText(bytes)) { // multicast / FUOTA text answer
        return decodeGroupAnswer(bytes);
    }
    if ((Number(port) === 17 || Number(port) === 18) && bytes.length === 2) {
        decode.lorawanConfig = decodeSettingEcho(bytes, Number(port));
        return decode;
    }
    if (Number(port) === 19 && bytes.length === 4) {
        decode.lorawanConfig = decodeMsgInfoEcho(bytes);
        return decode;
    }
    var parser = getParser(bytes[1]);
    if (!parser) {
        return decode;
    }
    switch (bytes[0]) {
        case 0:
            decode.boot = parser(bytes);
            break;
        case 1:
            decode.deviceinfo = getDeviceinfo(bytes, port);
            decode.devicedata = parser(bytes);
            break;
        case 2:
            decode.responce = parser(bytes);
            break;
        case 3:
            decode.alarm = parser(bytes);
            break;
        case 4:
            decode.samples = parser(bytes);
            break;
        default:
            break;
    }
    return decode;
}

// =====================================================================
// MULTICAST AND FUOTA: the text answers on FPort 3
// The board answers a multicast or FUOTA command sent as text (see
// MULTICAST AND FUOTA in the encoder below), and a restart sent to a
// multicast group, with one line of text, NAME=value and a line end.
// It is decoded by its name, e.g. MCAST=1,00:76:E7:E5,0,255 ->
// { "MCAST": "1,00:76:E7:E5,0,255" }, OTA=1,120,518,3 -> { "OTA":
// "1,120,518,3" }; a name that comes twice gives a list. Only these names
// are decoded: any other text gives nothing.
// =====================================================================

var GROUP_ANSWERS = ["MCAST", "MC", "MCADDR", "MCNWKSKEY", "MCAPPSKEY", "OTA", "ATZ"];

// true for bytes that are plain text (letters, digits, signs, line ends)
function isPlainText(bytes) {
    for (var i = 0; i < bytes.length; i++) {
        var c = bytes[i];
        if (c !== 10 && c !== 13 && (c < 32 || c > 126)) {
            return false;
        }
    }
    return true;
}

function decodeGroupAnswer(bytes) {
    var text = "";
    var i;
    for (i = 0; i < bytes.length; i++) {
        text += String.fromCharCode(bytes[i]);
    }
    var out = {};
    var lines = text.split("\n");
    for (i = 0; i < lines.length; i++) {
        var line = lines[i].replace(/\r/g, "").trim();
        if (line === "") {
            continue;
        }
        var eq = line.indexOf("=");
        var key = eq > 0 ? line.substring(0, eq).replace(/^AT\+/, "").trim() : "";
        if (GROUP_ANSWERS.indexOf(key) < 0) {
            return {};
        }
        var value = line.substring(eq + 1).trim();
        if (out[key] === undefined) {
            out[key] = value;
        } else if (Array.isArray(out[key])) {
            out[key].push(value);
        } else {
            out[key] = [out[key], value];
        }
    }
    return out;
}

// =====================================================================
// ADR (FPort 17) and MESSAGE TYPE (FPort 18) ECHO: the answer to that
// downlink, as on the SHT40 node
//   [0] the value now stored   [1] 0xFF (the SHT40 node's battery byte)
// The values read as in the SHT40 codec: ON / OFF, CONFIRMED / UNCONFIRMED.
// =====================================================================

function decodeSettingEcho(bytes, port) {
    if (port === 17) {
        return {
            messageType: "ADR setting",
            adr: bytes[0] === 1 ? "ON" : "OFF"
        };
    }
    return {
        messageType: "Message type setting",
        msgtype: bytes[0] === 1 ? "CONFIRMED" : "UNCONFIRMED"
    };
}

// MSGINFO echo (FPort 19), the answer to a port 19 downlink:
//   [0] ADR 1 / 0   [1] SF 7 .. 12   [2] type 1 confirmed / 0 unconfirmed
//   [3] 0xFF (the SHT40 node's battery byte)
function decodeMsgInfoEcho(bytes) {
    return {
        messageType: "LoRaWAN settings",
        adr: bytes[0] === 1 ? "ON" : "OFF",
        sf: bytes[1],
        msgtype: bytes[2] === 1 ? "CONFIRMED" : "UNCONFIRMED"
    };
}

// =====================================================================
// RELAY EVENT (FPort 4): sent by a controller when its relay schedule
// switches a relay ON or OFF
//   (layout with one byte per relay; the MS-L5-CT-X1 board since 21 Oct 2026 sends
//   both relay states in [2] as bits and everything after it one byte
//   earlier, see decodeRelayEvent)
//   [0] 0x01 relay change   [1] application type 0 single, 1 three phase
//   [2] relay 1 0/1 (three phase: 1 after START, 0 after STOP)
//   [3] relay 2 0/1 (0xFF in three phase)
//   [4] changed: bit 0 relay 1, bit 1 relay 2   [5] cause: 1 schedule
//   [6] slot 0-9 holding relay 1 ON (0xFF none)  [7] its type
//   [8] slot holding relay 2 ON                  [9] its type
//       type: 1 regular, 2 cyclic, 3 trigger, 4 cyclic with steps
//   [10..13] time stamp, UTC
// Then one 11-byte reason block per relay (relay 1 at [14], relay 2 at
// [25], 36 bytes in all):
//   [0] reason, see RELAY_REASONS (0 = relay not changed)
//   [1] trigger field (RS485 1-20, analog channel)
//   [2] trigger condition, see TRIGGER_CONDITIONS (0xFF = no trigger)
//   [3..6] trigger value x 100, [7..10] threshold x 100 (Min for between)
//          (signed 32 bit, big endian, -2147483648 = none)
//   For a relay that has just gone OFF, [6..9] name the schedule that
//   held it ON.
// MS-L5-CT-X1: then the Max x 100 of a between trigger, [36..39] relay 1 and
// [40..43] relay 2 (44 bytes in all; -2147483648 = none).
// MS-L3-CT-X2 (46 bytes in all): [36] the 8 relays, bit 0 relay 1 ... bit 7
// relay 8; [37] the changed ones, the same bits; then the Max x 100,
// [38..41] relay 1 and [42..45] relay 2.
// =====================================================================

var SCHEDULE_TYPES = ["none", "regular", "cyclic", "trigger", "cyclic with steps"];

function scheduleRef(slot, type) {
    if (slot === 0xFF) {
        return "none";
    }
    return { slot: slot, type: SCHEDULE_TYPES[type] || "unknown" };
}

var RELAY_REASONS = ["not changed", "schedule ON time", "schedule OFF time",
    "trigger condition met", "trigger condition no longer met",
    "trigger sensor not answering", "trigger time window ended"];
var TRIGGER_CONDITIONS = ["greater than", "less than", "between 10 and 40"];
var NO_VALUE = -2147483648;

function readInt32(bytes, i) {
    return (bytes[i] << 24) | (bytes[i + 1] << 16) | (bytes[i + 2] << 8) |
        bytes[i + 3];
}

// Adds relay<n>Reason and, for a trigger schedule, relay<n>Trigger from the
// reason block at bytes[i]. maxAt: where this relay's between Max is, or -1.
function addRelayReason(ev, n, bytes, i, maxAt) {
    var reason = bytes[i];
    if (reason === 0) {
        return;
    }
    ev["relay" + n + "Reason"] = RELAY_REASONS[reason] || "unknown";
    if (bytes[i + 2] !== 0xFF) {
        var value = readInt32(bytes, i + 3);
        var threshold = readInt32(bytes, i + 7);
        var max = maxAt >= 0 ? readInt32(bytes, maxAt) : NO_VALUE;
        var trigger = {
            field: bytes[i + 1],
            condition: TRIGGER_CONDITIONS[bytes[i + 2]] || "unknown",
            value: value === NO_VALUE ? "none" : value / 100
        };
        if (bytes[i + 2] === 2 && max !== NO_VALUE) {
            // between the user's Min and Max
            trigger.condition = "between";
            trigger.min = threshold / 100;
            trigger.max = max / 100;
        } else if (threshold !== NO_VALUE) {
            trigger.threshold = threshold / 100;
        }
        ev["relay" + n + "Trigger"] = trigger;
    }
}

// MS-L5-CT-X1 since 21 Oct 2026 sends both relay states in one byte, [2] bit 0
// relay 1, bit 1 relay 2, so every byte after it comes one place earlier
// (13, 35 or 43 bytes in all; one byte per relay: 14, 36 or 44).
// MS-L3-CT-X2: 46 bytes (38 without the Max values), relays 3-8 added as
// relay3 ... relay8 and relay3Changed ... relay8Changed.
function decodeRelayEvent(bytes) {
    var ev = {};
    ev.messageType = "Relay Event";
    var n = bytes.length;
    var packed = (n === 13 || n === 35 || n === 43);
    if (bytes[0] !== 1 || n < 13 || (!packed && n < 14)) {
        ev.event = "unknown";
        return ev;
    }
    var eight = (n === 38 || n === 46); // MS-L3-CT-X2
    var o = packed ? -1 : 0; // place of the bytes after the relay states
    var r1 = packed ? (bytes[2] & 0x01) : bytes[2];
    var r2 = packed ? ((bytes[2] >> 1) & 0x01) : bytes[3];
    var three = bytes[1] === 1;
    ev.event = "relay_change";
    ev.cause = bytes[5 + o] === 1 ? "schedule" : "unknown";
    ev.applicationType = three ? "Three Phase" : "Single Phase";
    ev.relay1 = r1;
    ev.relay1Changed = (bytes[4 + o] & 0x01) !== 0;
    ev.relay1Schedule = scheduleRef(bytes[6 + o], bytes[7 + o]);
    var reasons = n >= 36 + o;
    var maxes = eight ? n === 46 : n >= 44 + o;
    var max1 = eight ? 38 : 36 + o;
    var max2 = eight ? 42 : 40 + o;
    if (reasons) {
        addRelayReason(ev, 1, bytes, 14 + o, maxes ? max1 : -1);
    }
    if (three) {
        ev.motor = r1 === 1 ? "START" : "STOP";
    } else {
        ev.relay2 = r2;
        ev.relay2Changed = (bytes[4 + o] & 0x02) !== 0;
        ev.relay2Schedule = scheduleRef(bytes[8 + o], bytes[9 + o]);
        if (reasons) {
            addRelayReason(ev, 2, bytes, 25 + o, maxes ? max2 : -1);
        }
    }
    if (eight) {
        for (var r = 3; r <= 8; r++) {
            ev["relay" + r] = (bytes[36] >> (r - 1)) & 0x01;
            ev["relay" + r + "Changed"] = ((bytes[37] >> (r - 1)) & 0x01) !== 0;
        }
        if (three) { // the 4 motors as in the periodic frame, 1 ON, 0 OFF
            delete ev.motor;
            for (var m = 1; m <= 4; m++) {
                ev["motor" + m] = ev["relay" + (2 * m - 1)];
            }
        }
    }
    ev.Systimestamp = readUint32(bytes, 10 + o);
    return ev;
}

// Relays 3-8 of the MS-L3-CT-X2 board in a periodic frame, 3 bytes in front
// of the controller block:
//   [0xD7] [0xC0 | relays 3-7, bit 0 = relay 3] [0xC0 | relay 8 in bit 0]
// (the same block sits behind relay 2 in the port 5 response of firmware
// before 27 Nov 2026). Returns the relay 3-8 bits (bit 0 = relay 3), or -1
// when the frame has no such block (MS-L5-CT-X1).
var RELAY_EXT_MARK = 0xD7;

function relayExtAt(bytes, i) {
    if (i < 2 || i + 2 >= bytes.length || bytes[i] !== RELAY_EXT_MARK ||
        (bytes[i + 1] & 0xE0) !== 0xC0 || (bytes[i + 2] & 0xF0) !== 0xC0) {
        return -1;
    }
    return (bytes[i + 1] & 0x1F) | ((bytes[i + 2] & 0x01) << 5);
}

// Periodic frame of a controller: the block sits just before the controller
// block (3 bytes) and the time stamp (4 bytes)
function periodicRelayExt(bytes) {
    return isController(bytes[1]) ? relayExtAt(bytes, bytes.length - 10) : -1;
}

function getParser(deviceType) {
    switch (deviceType) {
        case 0:
        case 2:
            return getRS485Data;
        case 1:
        case 3:
            return getAnalogData;
        case 4:
            return getCombinedData;
        case 16:
            return getMacSenseData;
        default:
            return null;
    }
}

// Common block of a periodic frame. Nodes send a battery byte (x10) just
// before the time stamp. Controllers are mains powered and send no
// battery byte: the byte there is a relay state, so it is not reported.
function getDeviceinfo(bytes, port) {
    var devInfo = {};
    devInfo.manufacturer = "Macnman India";
    devInfo.protocall = "LoRaWAN";
    devInfo.uplinkPort = port;
    devInfo.deviceID = bytes[1];
    if (!isController(bytes[1])) {
        devInfo.battery = bytes[bytes.length - 5] / 10;
    }
    devInfo.Systimestamp = readTimestamp(bytes);
    return devInfo;
}

// =====================================================================
// BOOT FRAME (frame type 0), 18 bytes
//   [0] 0x00   [1] device type
//   [2..5]   chip identity (company ID 3 bytes + device ID)
//   [6..8]   controllers: hardware version   nodes: firmware version
//   [9..11]  controllers: firmware version   nodes: hardware version
//   [12,13]  uplink interval, seconds (65535: 65535 s or longer)
//   [14..17] time stamp
// =====================================================================

function decodeBootMessage(bytes) {
    var boot_data = {};
    boot_data.messageType = "Boot Message";
    boot_data.OEM_ID = str_pad(bytes[2]) + str_pad(bytes[3]) +
        str_pad(bytes[4]) + str_pad(bytes[5]);
    // versions as plain numbers, "1.0.0", as in the SHT40 codec
    var first = bytes[6] + "." + bytes[7] + "." + bytes[8];
    var second = bytes[9] + "." + bytes[10] + "." + bytes[11];
    if (isController(bytes[1])) {
        boot_data.FR = second;
        boot_data.HW = first;
    } else {
        boot_data.FR = first;
        boot_data.HW = second;
    }
    // uplink interval in seconds; the frame has 2 bytes, so an interval
    // above 65535 s (up to 86400) shows as 65535
    boot_data.TDCM = readUint16(bytes, 12);
    boot_data.Systimestamp = readUint32(bytes, 14);
    return boot_data;
}

// Controller block of a periodic frame, just before the time stamp.
// tail: where it starts (the byte after the last field), or undefined.
//   MS-L5-CT-X1 since 21 Oct 2026 (6 bytes left): [application type 0 single /
//     1 three phase] [relays: bit 0 relay 1, bit 1 relay 2]
//   one byte per relay (7 bytes left): [application type] [relay 1]
//     [relay 2, or 0xFF in three phase]; the MS-L3-CT-X2 board sends this
//     form, with its relays 3-8 block in front (see relayExtAt)
// Single phase: r1Status, r2Status; three phase: status (relay 1), as MS-L5-CT-X1.
// MS-L3-CT-X2: r3Status ... r8Status as well (in three phase relay 3, 5, 7
// are START relays as relay 1, relay 4, 6, 8 STOP relays as relay 2).
function decodeControllerTail(bytes, tail) {
    var n = bytes.length;
    var controller = {};
    var appType, r1, r2;
    var ext = periodicRelayExt(bytes);
    if (ext < 0 && tail !== undefined && n - tail === 6) {
        appType = bytes[tail];
        r1 = bytes[tail + 1] & 0x01;
        r2 = bytes[tail + 1] & 0x02;
    } else {
        appType = bytes[n - 7];
        r1 = bytes[n - 6];
        r2 = bytes[n - 5];
    }
    controller.appType = appType ? "Three Phase" : "Single Phase";
    if (appType === 0) {
        controller.r1Status = r1 ? "on" : "off";
        controller.r2Status = r2 ? "on" : "off";
    } else {
        controller.status = r1 ? "on" : "off";
    }
    if (ext >= 0) {
        for (var r = 3; r <= 8; r++) {
            controller["r" + r + "Status"] = ((ext >> (r - 3)) & 0x01) ? "on" : "off";
        }
    }
    return controller;
}

// The byte after the 20 Modbus fields of an RS485 controller frame (each
// field: a header byte and its values, see decodeModbusFields), or
// undefined when the fields do not fit the frame.
function rs485FieldsEnd(bytes) {
    var i = 2;
    for (var f = 0; f < 20; f++) {
        if (i >= bytes.length) {
            return undefined;
        }
        var h = decodeByte(bytes[i]);
        var size = (h.dataType <= 1) ? 2 : ((h.dataType <= 5) ? 4 : 0);
        i += 1 + size * h.numRegisters;
    }
    return i;
}

// The byte after the 2 channels of an analog controller frame (mode 0: one
// byte, modes 1 to 3: mode + 2 bytes).
function analogChannelsEnd(bytes) {
    var i = 2;
    for (var c = 0; c < 2; c++) {
        i += (bytes[i] >= 1 && bytes[i] <= 3) ? 3 : 1;
    }
    return i;
}

// =====================================================================
// ANALOG NODE (1) AND ANALOG CONTROLLER (3)
// =====================================================================

function getAnalogData(bytes) {
    if (bytes[0] === 0) {
        return decodeBootMessage(bytes);
    } else if (bytes[0] === 1) {
        return decodeAnalogPayload(bytes);
    } else if (bytes[0] === 4) {
        return decodeAnalogAlarm(bytes);
    }
}

// Periodic frame. Per channel: [mode], then [value hi][value lo] unless
// the mode is 0.
//   mode 0 disabled
//   mode 1 current, sent in uA, reported in mA
//   mode 2 voltage, sent in mV, reported in V
//   mode 3 digital level, sent as a voltage in mV, HIGH above 1.8 V
//          (the same threshold as in the controller)
// Controller: the channels are followed by the controller block and the
// time stamp. Node: by a battery byte and the time stamp (V5.0 layout).
function decodeAnalogPayload(bytes) {
    var analog_data = {};
    analog_data.messageType = "Payload";
    analog_data.analogData = {};
    var tail = bytes[1] === 3 ? analogChannelsEnd(bytes) : undefined;
    var lastIndex = bytes[1] <= 1 ? (bytes.length - 5) :
        ((bytes.length - tail === 6) ? (tail - 1) : (bytes.length - 8));
    if (periodicRelayExt(bytes) >= 0) {
        lastIndex = bytes.length - 11;  // relays 3-8 block in front of the controller block
    }
    var channel = 0;
    for (var i = 2; i <= lastIndex; i++) {
        var name = "channel_" + String.fromCharCode(97 + channel);
        switch (bytes[i]) {
            case 0:
                analog_data.analogData[name] = "disabled";
                break;
            case 1:
                analog_data.analogData[name + "_current"] = readUint16(bytes, i + 1) / 1000;
                i += 2;
                break;
            case 2:
                analog_data.analogData[name + "_voltage"] = readUint16(bytes, i + 1) / 1000;
                i += 2;
                break;
            case 3:
                analog_data.analogData[name + "_level"] =
                    (readUint16(bytes, i + 1) / 1000) > 1.8 ? "HIGH" : "LOW";
                i += 2;
                break;
            default:
                break;
        }
        channel++;
    }
    if (bytes[1] === 3) {
        analog_data.controller = decodeControllerTail(bytes, tail);
    }
    return analog_data;
}

// Set point of an analog trigger: [mode] then the value as above.
function readAnalogSetPoint(bytes, i, out, key) {
    switch (bytes[i]) {
        case 0:
            out[key] = "disabled";
            return i;
        case 1:
        case 2:
            out[key] = readUint16(bytes, i + 1) / 1000;
            return i + 2;
        case 3:
            out[key] = (readUint16(bytes, i + 1) / 1000) > 1.8 ? "HIGH" : "LOW";
            return i + 2;
        default:
            return i;
    }
}

// Analog alarm frame (frame type 4), V5.0 layout, not used by the
// controllers. Per trigger: 0x0A error, 0x0B disabled, otherwise
// [T][set point mode + value][T].
function decodeAnalogAlarm(bytes) {
    var trigger_data = {};
    var i = 2;
    trigger_data.messageType = "Alarm";
    if (bytes[i] === 0x0A) {
        trigger_data.Trigger1 = "Error";
    } else if (bytes[i] === 0x0B) {
        trigger_data.Trigger1 = "Disabled";
    } else {
        trigger_data.T1 = bytes[i];
        i = readAnalogSetPoint(bytes, i + 1, trigger_data, "setPoint1");
        trigger_data.T2 = bytes[++i];
    }
    ++i; // second trigger
    if (bytes[i] === 0x0A) {
        trigger_data.Trigger2 = "Error";
    } else if (bytes[i] === 0x0B) {
        trigger_data.Trigger2 = "Disabled";
    } else {
        trigger_data.T3 = bytes[i];
        i = readAnalogSetPoint(bytes, i + 1, trigger_data, "setPoint2");
        trigger_data.T4 = bytes[++i];
    }
    return trigger_data;
}

// =====================================================================
// RS485 + ANALOG CONTROLLER (4), MS-L3-CT-X2
// Periodic frame: [0x01][0x04]
//   4 analog channels, each [mode] + [value hi][value lo] unless mode 0
//     (modes as in the analog frame: 0 disabled, 1 current uA, 2 voltage mV,
//      3 digital level, HIGH above 1.8 V)
//   Modbus fields 1-20 as in the RS485 frame (as many as fit the data rate)
//   relays 3-8 block, controller block, time stamp
// Output, the names of the analog and the RS485 frame together: analogData
// (channel_a ... channel_d), field1 ... field20, controller.
// =====================================================================

var COMBINED_CHANNELS = 4;

function getCombinedData(bytes) {
    if (bytes[0] === 0) {
        return decodeBootMessage(bytes);
    } else if (bytes[0] === 1) {
        return decodeCombinedPayload(bytes);
    }
    return "Error";
}

// Three phase on the MS-L3-CT-X2: the 4 motors by number, motor1 ... motor4,
// 1 after START, 0 after STOP. Motor 1 is on relays 1-2, motor 2 on 3-4,
// motor 3 on 5-6, motor 4 on 7-8; the START relay holds the state.
function motorStates(controller) {
    if (controller.appType !== "Three Phase") {
        return controller;
    }
    var out = { appType: controller.appType, motor1: controller.status === "on" ? 1 : 0 };
    for (var m = 2; m <= 4; m++) {
        var state = controller["r" + (2 * m - 1) + "Status"];
        if (state !== undefined) {
            out["motor" + m] = state === "on" ? 1 : 0;
        }
    }
    return out;
}

function decodeCombinedPayload(bytes) {
    var data = {};
    var i = 2;
    data.messageType = "Payload";
    data.analogData = {};
    for (var ch = 0; ch < COMBINED_CHANNELS; ch++) {
        var name = "channel_" + String.fromCharCode(97 + ch);
        var mode = bytes[i++];
        if (mode === 0) {
            data.analogData[name] = "disabled";
            continue;
        }
        var raw = readUint16(bytes, i);
        i += 2;
        if (mode === 1) { // uA -> mA, 3 decimals, as MS-L5-CT-X1
            data.analogData[name + "_current"] = raw / 1000;
        } else if (mode === 2) { // mV -> V, 3 decimals, as MS-L5-CT-X1
            data.analogData[name + "_voltage"] = raw / 1000;
        } else if (mode === 3) {
            data.analogData[name + "_level"] = (raw / 1000) > 1.8 ? "HIGH" : "LOW";
        }
    }
    var lastIndex = bytes.length - 8;
    if (periodicRelayExt(bytes) >= 0) {
        lastIndex -= 3;
    }
    decodeModbusFields(bytes, i, lastIndex, data);
    data.controller = motorStates(decodeControllerTail(bytes, undefined));
    return data;
}

// =====================================================================
// RS485 NODE (0) AND RS485 CONTROLLER (2)
// =====================================================================

function getRS485Data(bytes) {
    if (bytes[0] === 0) {
        return decodeBootMessage(bytes);
    } else if (bytes[0] === 1) {
        return decodeUplinkBytes(bytes);
    } else if (bytes[0] === 2) {
        return decodeResponce(bytes);
    } else if (bytes[0] === 3) {
        return decodeAlarm(bytes);
    }
    return "Error";
}

// Field header byte: bits 7..5 data type, bits 4..0 number of values.
function decodeByte(encodedByte) {
    return {
        dataType: (encodedByte >> 5) & 0x07,
        numRegisters: encodedByte & 0x1F
    };
}

// Modbus field list in bytes[start..end]. Each field is a header byte,
// then its values:
//   type 0 int16, 1 uint16 (2 bytes per value)
//   type 2 int32 ABCD, 3 int32 CDAB, 4 float ABCD, 5 float CDAB (4 bytes)
//   type 6 field disabled, 7 slave error (no value bytes)
// The fields are written into result as field1, field2, ...
function decodeModbusFields(bytes, start, end, result) {
    var fieldIndex = 1;
    for (var i = start; i <= end; i++) {
        var key = "field" + fieldIndex;
        var header = decodeByte(bytes[i]);
        var count = header.numRegisters;
        var params = [];
        var k;
        switch (header.dataType) {
            case 0:
                for (k = 0; k < count; k++) {
                    params.push(readInt16(bytes, i + 1));
                    i += 2;
                }
                result[key] = (count === 1) ? params[0] : params;
                break;
            case 1:
                for (k = 0; k < count; k++) {
                    params.push(readUint16(bytes, i + 1));
                    i += 2;
                }
                result[key] = (count === 1) ? params[0] : params;
                break;
            case 2:
            case 3:
                for (k = 0; k < count; k++) {
                    params.push(parseFloat(GetLongInt(
                        [bytes[i + 1], bytes[i + 2], bytes[i + 3], bytes[i + 4]],
                        header.dataType === 3 ? 0 : 1).toFixed(3)));
                    i += 4;
                }
                result[key] = (count === 1) ? params[0] : params;
                break;
            case 4:
            case 5:
                for (k = 0; k < count; k++) {
                    params.push(parseFloat(GetFloat(
                        [bytes[i + 1], bytes[i + 2], bytes[i + 3], bytes[i + 4]],
                        header.dataType === 5 ? 0 : 1).toFixed(3)));
                    i += 4;
                }
                result[key] = (count === 1) ? params[0] : params;
                break;
            case 6:
                result[key] = "Disabled";
                break;
            case 7:
                result[key] = "Slave Error";
                break;
            default:
                break;
        }
        fieldIndex++;
    }
    return result;
}

// Periodic frame: [0x01][device type] + 20 fields + (controller block or
// battery byte) + time stamp.
// A field read with Modbus function 1 or 2 (coils, discrete inputs): the
// MS-L3-CT-X2 board sends one 2-byte value (0 / 1) per coil; the port 13
// response sends one 2-byte value per 8 coils (bit 0 = the first coil).
function decodeUplinkBytes(bytes) {
    var rs485_data = {};
    rs485_data.messageType = "Payload";
    var tail = bytes[1] === 2 ? rs485FieldsEnd(bytes) : undefined;
    var lastIndex = bytes[1] <= 1 ? bytes.length - 6 :
        ((tail !== undefined && bytes.length - tail === 6) ? tail - 1 : bytes.length - 8);
    if (periodicRelayExt(bytes) >= 0) {
        lastIndex = bytes.length - 11;  // relays 3-8 block in front of the controller block
    }
    decodeModbusFields(bytes, 2, lastIndex, rs485_data);
    if (bytes[1] === 2) {
        rs485_data.controller = decodeControllerTail(bytes, tail);
    }
    return rs485_data;
}

// =====================================================================
// RESPONSE FRAME (frame type 2): answer to a downlink
//   [0] 0x02  [1] 0x02  [2] downlink port  [3] state (0 = OK)
//   [4..]  port specific   last 4 bytes: time stamp (UTC)
// =====================================================================

function decodeResponce(bytes) {
    var responceData = {};
    responceData.messageType = "Responce";
    responceData.portNumber = bytes[2];
    responceData.status = bytes[3] === 0 ? "SUCCSESS" : "ERROR";
    if (responceData.status !== "SUCCSESS") {
        return responceData;
    }
    switch (responceData.portNumber) {
        case 5: // relay control: [4] application type, then (10 bytes)
                // [5] the relays as bits, bit 0 relay 1, bit 1 relay 2,
                // on the MS-L3-CT-X2 board up to bit 7 relay 8 (relay3 ...
                // relay8); older: [5] relay 1 [6] relay 2, one byte each
            responceData.applicationType = bytes[4] === 0 ? "Single Phase" : "Three Phase";
            var r;
            if (bytes.length === 10) {
                for (r = 1; r <= 8; r++) {
                    responceData["relay" + r] = (bytes[5] >> (r - 1)) & 0x01;
                }
            } else {
                responceData.relay1 = bytes[5];
                responceData.relay2 = bytes[6];
                var ext = relayExtAt(bytes, 7); // MS-L3-CT-X2 firmware before 27 Nov 2026
                for (r = 3; ext >= 0 && r <= 8; r++) {
                    responceData["relay" + r] = (ext >> (r - 3)) & 0x01;
                }
            }
            responceData.Systimestamp = readTimestamp(bytes);
            break;
        case 6: // uplink interval: [4,5] seconds, or [4..7] when the
                // downlink had 4 bytes
            responceData.txTime = bytes.length >= 12 ?
                readUint32(bytes, 4) : readUint16(bytes, 4);
            responceData.Systimestamp = readTimestamp(bytes);
            break;
        case 8: // Modbus write. The controller answers a port 9 register
        case 9: // write with port 8 in byte [2] as well.
            // [4] slave ID [5] number of registers [6,7] address [8..] value
            responceData.slaveId = bytes[4];
            responceData.numberofreg = bytes[5];
            responceData.address = readUint16(bytes, 6);
            // The value is 2 or 4 bytes: take the size from the frame.
            responceData.value = (bytes.length - 12 >= 4) ?
                readUint32(bytes, 8) : readUint16(bytes, 8);
            responceData.Systimestamp = readTimestamp(bytes);
            break;
        case 10: // Modbus field stored (port 10) or read back (port 15)
            // [4] field [5] slave [6] function [7] enable [8] data type
            // [9] number of values [10,11] register address
            responceData.field = bytes[4];
            responceData.slaveId = bytes[5];
            responceData.functionCode = bytes[6];
            responceData.enable = bytes[7];
            responceData.dataType = bytes[8];
            responceData.numberOfResistors = bytes[9];
            responceData.address = readUint16(bytes, 10);
            responceData.Systimestamp = readTimestamp(bytes);
            break;
        case 11: // alarm stored (port 11) or read back (port 14)
            // [4] slot [5..8] start [9..12] stop (seconds from midnight)
            // [13] days [14] relay [15] type [16] enable, then
            // type 2: [17..20] ON s [21..24] OFF s
            // type 3: [17..20] threshold [21] level [22] field
            //         31 bytes: [23..26] Max; threshold (Min for level 2)
            //         and Max are signed x 100 and decode to the real
            //         value (25.5); level 2 adds min and max. Shorter
            //         frame: the whole-number threshold as stored.
            // type 4: [17..] the steps in use, 4 bytes each: [relays as
            //         bits, bit 0 relay 1][seconds, 3 bytes]; decoded as
            //         steps [{"relays":[1,2],"time":10}, ...], none: no
            //         steps key
            responceData.index = bytes[4];
            responceData.startTime = readUint32(bytes, 5);
            responceData.stopTime = readUint32(bytes, 9);
            responceData.dayData = bytes[13];
            responceData.relayStatus = bytes[14];
            responceData.triggerType = bytes[15];
            responceData.enable = bytes[16];
            if (responceData.triggerType === 2) {
                responceData.onTime = readUint32(bytes, 17);
                responceData.offTime = readUint32(bytes, 21);
            } else if (responceData.triggerType === 3) {
                var x100 = bytes.length >= 31;
                responceData.sensorValue = x100 ?
                    readInt32(bytes, 17) / 100 : readUint32(bytes, 17);
                responceData.level = bytes[21];
                responceData.rs485Field = bytes[22];
                if (x100 && responceData.level === 2) {
                    responceData.min = responceData.sensorValue;
                    responceData.max = readInt32(bytes, 23) / 100;
                }
            } else if (responceData.triggerType === 4) {
                var steps = [];
                for (var s = 17; s + 8 <= bytes.length; s += 4) {
                    var stepRelays = [];
                    for (r = 1; r <= 8; r++) {
                        if ((bytes[s] >> (r - 1)) & 0x01) {
                            stepRelays.push(r);
                        }
                    }
                    steps.push({ relays: stepRelays,
                        time: (bytes[s + 1] << 16) | (bytes[s + 2] << 8) | bytes[s + 3] });
                }
                if (steps.length > 0) {
                    responceData.steps = steps;
                }
            }
            responceData.Systimestamp = readTimestamp(bytes);
            break;
        case 12: // RS485 baud rate: [4,5] baud [6] parity
            responceData.baudrate = readUint16(bytes, 4);
            responceData.parity = bytes[6];
            responceData.Systimestamp = readTimestamp(bytes);
            break;
        case 13: // register read now: [4..] one field as in a periodic frame
            responceData.values = decodeModbusFields(bytes, 4, bytes.length - 5,
                { messageType: "Payload" });
            responceData.Systimestamp = readTimestamp(bytes);
            break;
        default:
            break;
    }
    return responceData;
}

// =====================================================================
// RS485 ALARM FRAME (frame type 3), V5.0 layout, not used by the
// controllers. Per trigger: 0x0A error, 0x0B disabled, otherwise
// [T 4 bytes][set point type + value][T 4 bytes].
// =====================================================================

function readRS485SetPoint(bytes, i, out, key) {
    switch (bytes[i]) {
        case 0:
            out[key] = readInt16(bytes, i + 1);
            return i + 2;
        case 1:
            out[key] = readUint16(bytes, i + 1);
            return i + 2;
        case 2:
        case 3:
            out[key] = parseFloat(GetLongInt(
                [bytes[i + 1], bytes[i + 2], bytes[i + 3], bytes[i + 4]],
                bytes[i] === 3 ? 0 : 1).toFixed(3));
            return i + 4;
        case 4:
        case 5:
            out[key] = parseFloat(GetFloat(
                [bytes[i + 1], bytes[i + 2], bytes[i + 3], bytes[i + 4]],
                bytes[i] === 5 ? 0 : 1).toFixed(3));
            return i + 4;
        case 10:
            out[key] = "Slave Error";
            return i;
        case 11:
            out[key] = "Disabled";
            return i;
        default:
            return i;
    }
}

function readLongAt(bytes, i) {
    return GetLongInt([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]], 1);
}

function decodeAlarm(bytes) {
    var trigger_data = {};
    var i = 2;
    trigger_data.messageType = "Alarm";
    if (bytes[i] === 0x0A) {
        trigger_data.Trigger1 = "Error";
    } else if (bytes[i] === 0x0B) {
        trigger_data.Trigger1 = "Disabled";
    } else {
        trigger_data.T1 = readLongAt(bytes, i);
        i = readRS485SetPoint(bytes, i + 4, trigger_data, "setPoint1");
        trigger_data.T2 = readLongAt(bytes, i + 1);
        i += 4;
    }
    ++i; // second trigger
    if (bytes[i] === 0x0A) {
        trigger_data.Trigger2 = "Error";
    } else if (bytes[i] === 0x0B) {
        trigger_data.Trigger2 = "Disabled";
    } else {
        trigger_data.T3 = readLongAt(bytes, i);
        i = readRS485SetPoint(bytes, i + 4, trigger_data, "setPoint2");
        trigger_data.T4 = readLongAt(bytes, i + 1);
    }
    return trigger_data;
}

// =====================================================================
// MACSENSE V2.0 (16), V5.0 layouts, not checked against firmware
// =====================================================================

function getMacSenseData(bytes) {
    if (bytes[0] === 0) {
        return decodeBootMessage(bytes);
    } else if (bytes[0] === 1) {
        return getSensorData(bytes);
    } else if (bytes[0] === 2) {
        return decodeResponce(bytes);
    } else if (bytes[0] === 3) {
        return decodeTrigerData(bytes);
    } else if (bytes[0] === 4) {
        return decodeSamplingData(bytes);
    }
}

// Sensor byte: bits 7..5 sensor code, bits 4..0 value type.
function getDataTypeAndSensor(encodedByte) {
    return {
        dataType: encodedByte & 0x1F,
        numRegisters: (encodedByte >> 5) & 0x07
    };
}

function getSensorData(bytes) {
    var sensorData = {};
    var b = bytes.slice(0, bytes.length - 5); // copy: battery + time stamp removed
    var i = 1;
    while (i < b.length - 1) {
        var decoded = getDataTypeAndSensor(b[++i]);
        var fieldName = SENSOR_FIELD_NAMES[decoded.numRegisters];
        switch (decoded.dataType) {
            case 0: // error
                sensorData[fieldName] = "Error";
                break;
            case 1: // int16: temperature and humidity / 100, pressure and level / 10
                if (fieldName === "temperature" || fieldName === "humidity") {
                    sensorData[fieldName] = parseFloat((readInt16(b, i + 1) / 100).toFixed(2));
                    i += 2;
                } else if (fieldName === "pressure" || fieldName === "level") {
                    sensorData[fieldName] = parseFloat((readInt16(b, i + 1) / 10).toFixed(2));
                    i += 2;
                }
                break;
            case 2:
                sensorData[fieldName] = parseFloat(readUint16(b, i + 1).toFixed(2));
                i += 2;
                break;
            case 3:
                sensorData[fieldName] = parseFloat((readUint16(b, i + 1) / 100).toFixed(2));
                i += 2;
                break;
            default:
                break;
        }
    }
    return sensorData;
}

function decodeTrigerData(bytes) {
    var triggerData = {};
    triggerData.threshould1 = parseFloat(GetFloatFromBytes(bytes.slice(2, 6), 1).toFixed(3));
    triggerData[SENSOR_FIELD_NAMES[bytes[6]]] =
        parseFloat(GetFloatFromBytes(bytes.slice(7, 11), 1).toFixed(3));
    triggerData.threshould2 = parseFloat(GetFloatFromBytes(bytes.slice(11, 15), 1).toFixed(3));
    return triggerData;
}

function decodeSamplingData(bytes) {
    var sampleData = {};
    var fieldIndex = 1;
    var lastIndex = bytes.length - 8;
    sampleData.parameter = SENSOR_FIELD_NAMES[bytes[2]];
    sampleData.noofsamples = bytes[3];
    var i = 3;
    while (i <= lastIndex) {
        var key = sampleData.parameter + fieldIndex++;
        if (bytes[i] !== 0xFF) {
            sampleData[key] = parseFloat(
                GetFloatFromBytes(bytes.slice(i + 1, i + 5), 1).toFixed(3));
            i += 4;
        } else {
            sampleData[key] = "Error";
            i += 1;
        }
    }
    sampleData.battery = bytes[i + 1] / 10;
    sampleData.Systimestamp = readUint32(bytes, i + 2);
    return sampleData;
}

// =====================================================================
// DOWNLINK ENCODER
// The FPort selects the command, as on the MS-L5-CT-X1 board (the same JSON gives
// the same bytes); relay3 ... relay8, the relay bit mask of a schedule and
// the analog channels 101-104 are the additions for the MS-L3-CT-X2 board:
//    5  relay control, with response    relay1 ... relay8: 0 off, 1 on.
//                                       relay1 and relay2 together: one
//                                       byte (bit 0 relay 1, bit 1 relay
//                                       2), which sets both, as MS-L5-CT-X1; relays
//                                       3-8 stay. Any other set of relays:
//                                       one byte per relay (2 bytes, or 8
//                                       with any of relay3 ... relay8); a
//                                       relay not given stays as it is (03).
//                                       Three phase: relay1, relay3, relay5
//                                       and relay7 are the START relays:
//                                       1 gives START, 0 gives STOP
//    6  uplink interval                 txTime: 10 .. 86400 s; above
//                                       65535 s it goes out as 4 bytes
//    7  relay control, no response      as port 5
//    8  Modbus coil write               slaveId 1..247, numberofreg 1..16,
//                                       address, value: 65280 on / 0 off
//                                       (one coil), or bit 0 = first coil
//    9  Modbus register write           slaveId, numberofreg 1 or 2,
//                                       address, value (16 bit, or 32 bit
//                                       when numberofreg is 2)
//   10  store a Modbus field            Field 1..20, slaveId, functionCode
//                                       1..4, Enable, dataType 0..7,
//                                       numberOfParameters, Registeraddress
//                                       (1-based)
//   11  store an alarm                  index 0..9, startTime, stopTime
//                                       (not the same), dayData 0..127 (127
//                                       every day, 0 never), relayStatus (0 relay
//                                       1, 1 relay 2, 2 both; 3..255 a bit
//                                       mask, bit 0 relay 1 ... bit 7 relay
//                                       8), alarmType 1..4, enable; type 2:
//                                       onTime, offTime; type 3: condition,
//                                       rs485Field (1..20; 101..104 analog
//                                       channel 1..4) and threshold
//                                       (condition 0 / 1) or min and max
//                                       (condition 2), real values with up
//                                       to 2 decimals; or sensorValue, a
//                                       whole number in the older format;
//                                       type 4: steps, 1..9 of {"relays":
//                                       [relays 1..8], "time": 1..86400 s},
//                                       run one after the other (then
//                                       relayStatus may be left out)
//   12  RS485 baud rate and parity      baud 1200 .. 57600 (the list of the
//                                       Maya app), pairity 0 none, 1 odd,
//                                       2 even
//   13  read a register now             slaveId, functionCode, dataType,
//                                       numberOfParameters, Registeraddress
//   14  read an alarm back              index 0..9
//   15  read a Modbus field back        index 1..20
//   17  ADR                             adr 1 on, 0 off
//   18  message type                    msgtype 1 confirmed, 0 unconfirmed
//   19  ADR, SF and message type        adr 0..1, sf 7..12, msgtype 0..1
//  2, 3 multicast group and FUOTA      see MULTICAST AND FUOTA below
// Every key and value is checked before anything is sent. A JSON that does
// not fit raises an error with the reason (the key and what is allowed):
// an FPort that is no command port, a key that is not known, written wrong
// or not used by the command, a key that is missing, a value of the wrong
// kind (a list, true / false or a word where a number belongs) and a value
// out of range.
// =====================================================================

// The value of a JSON key as a number: a JSON number, or the same number as
// text ("12", "-5", "25.5"). Anything else gives NaN: a list (JavaScript
// reads [3] as 3), true / false, a word.
function plainNumber(value) {
    if (typeof value === "number") {
        return value;
    }
    if (typeof value === "string" && /^\s*-?\d+(\.\d+)?\s*$/.test(value)) {
        return Number(value);
    }
    return NaN;
}

// What was given, for the end of an error text: (got 9), (got "abc"),
// (got a list). Nothing for a key that is missing.
function gotText(value) {
    if (value === undefined) {
        return "";
    }
    if (value === null) {
        return " (got null)";
    }
    if (Array.isArray(value)) {
        return " (got a list of " + value.length + ")";
    }
    if (typeof value === "object") {
        return " (got an object)";
    }
    if (typeof value === "string") {
        return " (got \"" + (value.length > 24 ? value.slice(0, 24) + "..." : value) + "\")";
    }
    return " (got " + value + ")";
}

// "<name> must be <what>", or "<name> is missing: <what>" for a key that is
// not in the JSON; what was given comes behind it.
function valueError(name, what, value) {
    return new Error(name + (value === undefined ? " is missing: " : " must be ") + what + gotText(value));
}

function requireInt(value, name, min, max) {
    var v = plainNumber(value);
    if (isNaN(v) || Math.floor(v) !== v || v < min || v > max) {
        throw valueError(name, "a whole number from " + min + " to " + max, value);
    }
    return v;
}

function hasKey(data, key) {
    return Object.prototype.hasOwnProperty.call(data, key) && data[key] !== undefined;
}

// The number of letters to change, add, drop or swap with the next one to
// get b from a.
function editDistance(a, b) {
    var d = [], i, j;
    for (i = 0; i <= a.length; i++) {
        d.push([i]);
    }
    for (j = 1; j <= b.length; j++) {
        d[0].push(j);
    }
    for (i = 1; i <= a.length; i++) {
        for (j = 1; j <= b.length; j++) {
            var same = a.charAt(i - 1) === b.charAt(j - 1);
            d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (same ? 0 : 1));
            if (i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) &&
                a.charAt(i - 2) === b.charAt(j - 1)) {
                d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
            }
        }
    }
    return d[a.length][b.length];
}

// The hint of an error text: the one name of list that is word in other
// capitals or with a letter or two wrong, as (did you mean "name"?). A
// name of up to 3 letters: other capitals only; up to 5: one letter.
function didYouMean(word, list) {
    var w = String(word).toLowerCase();
    var best = "", bestD = 99, ties = 0;
    for (var i = 0; i < list.length; i++) {
        var name = String(list[i]);
        var d = editDistance(w, name.toLowerCase());
        if (d > (name.length <= 3 ? 0 : (name.length <= 5 ? 1 : 2))) {
            continue;
        }
        if (d < bestD) {
            bestD = d;
            best = name;
            ties = 1;
        } else if (d === bestD) {
            ties++;
        }
    }
    return ties !== 1 ? "" : " (did you mean \"" + best + "\"?)";
}

// keys of a Node-RED command that the flow takes out before the codec
var ROUTING_KEYS = ["app", "devices", "profile"];
var RELAY_KEYS = ["relay1", "relay2", "relay3", "relay4", "relay5", "relay6", "relay7", "relay8"];

function keyList(keys) {
    return keys === RELAY_KEYS ? "relay1 ... relay8" : keys.join(", ");
}

// Every key of the JSON must be a key of the command. keys: its keys, named
// in the error text; same: other names taken for a key, { other: key }
// ("" = a key of its own). A key that is not known and a value given under
// two of its names are refused. where: "fPort 6", for the error text;
// skip: a key that is not looked at.
function checkKeys(data, where, keys, same, skip) {
    var used = {};
    for (var k in data) {
        if (!hasKey(data, k) || k === "fPort" || k === "port" || k === skip) {
            continue;
        }
        var key = keys.indexOf(k) >= 0 ? k :
            (same && Object.prototype.hasOwnProperty.call(same, k) ? same[k] : undefined);
        if (key === undefined) {
            if (ROUTING_KEYS.indexOf(k) >= 0) {
                throw new Error("\"" + k + "\" picks the boards in a Node-RED command, it is not a key of " +
                    "the codec: leave it out here");
            }
            throw new Error("\"" + k + "\" is not a key of " + where + didYouMean(k, keys) +
                (keys.length ? ". Keys: " + keyList(keys) : ": it takes no other key"));
        }
        if (key === "") {
            key = k;
        }
        if (used[key] !== undefined) {
            throw new Error("\"" + used[key] + "\" and \"" + k + "\" are the same value: give one of them");
        }
        used[key] = k;
    }
}

// The keys of each command port.
var PORT_KEYS = {
    "5": RELAY_KEYS,
    "6": ["txTime"],
    "7": RELAY_KEYS,
    "8": ["slaveId", "numberofreg", "address", "value"],
    "9": ["slaveId", "numberofreg", "address", "value"],
    "10": ["Field", "slaveId", "functionCode", "Enable", "dataType", "numberOfParameters",
        "Registeraddress"],
    "11": ["index", "startTime", "stopTime", "dayData", "relayStatus", "alarmType", "enable",
        "onTime", "offTime", "threshold", "min", "max", "sensorValue", "condition", "rs485Field",
        "steps"],
    "12": ["baud", "parity"],
    "13": ["slaveId", "functionCode", "dataType", "numberOfParameters", "Registeraddress"],
    "14": ["index"],
    "15": ["index"],
    "17": ["adr"],
    "18": ["msgtype"],
    "19": ["adr", "sf", "msgtype"]
};

// The FPort of the JSON: "fPort" (or "port"), a number.
function portOf(data) {
    var a = data.fPort, b = data.port;
    if (a === undefined && b === undefined) {
        throw new Error("fPort is missing: put the port in the JSON, e.g. {\"fPort\":6,\"txTime\":300}");
    }
    var port = plainNumber(a !== undefined ? a : b);
    if (isNaN(port)) {
        throw new Error("fPort must be a number: 5 to 15 or 17 to 19" + gotText(a !== undefined ? a : b));
    }
    if (a !== undefined && b !== undefined && plainNumber(b) !== port) {
        throw new Error("\"fPort\" and \"port\" are not the same number: give one of them");
    }
    return port;
}

// A real value with up to 2 decimals, returned x 100 as a whole number
// (25.5 -> 2550, -5 -> -500), as the trigger limits travel.
function requireHundredths(value, name) {
    var v = plainNumber(value);
    if (isNaN(v) || v < -21474836.48 || v > 21474836.47) {
        throw valueError(name, "a number from -21474836.48 to 21474836.47", value);
    }
    var h = Math.round(v * 100);
    if (Math.abs(h - v * 100) > 1e-6 * Math.max(1, Math.abs(v * 100))) {
        throw new Error(name + " can have at most 2 decimals" + gotText(value));
    }
    return h;
}

// A time of day in seconds, 0 to 86400. As text only the plain number
// ("21600"): "0600" or "06.00" is refused, not read as 600 or 6 seconds.
function requireSeconds(value, name) {
    if (typeof value === "string" && !/^\s*(0|[1-9]\d*)\s*$/.test(value)) {
        throw valueError(name, "a whole number from 0 to 86400", value);
    }
    return requireInt(value, name, 0, 86400);
}

function pushUint16(bytes, value) {
    bytes.push((value >> 8) & 0xFF, value & 0xFF);
}

function pushUint32(bytes, value) {
    bytes.push((value >> 24) & 0xFF, (value >> 16) & 0xFF,
        (value >> 8) & 0xFF, value & 0xFF);
}

// First value that is not undefined: lets the old and the corrected key
// names both work ("pairity" / "parity", "condition" / "level").
function pick(a, b) {
    return a !== undefined ? a : b;
}

// Values per field (ports 10 and 13): one read holds 16 registers, so 1-16
// values of 16 bits (dataType 0 / 1, and coils / discrete inputs) or 1-8
// values of 32 bits (dataType 2-7).
function requireParameters(value, functionCode, dataType) {
    var wide = dataType >= 2 && functionCode >= 3;
    return requireInt(value, "numberOfParameters", 1, wide ? 8 : 16);
}

// Registeraddress counts from 1: the board asks register - 1 on the wire.
function requireRegister(value) {
    var v = plainNumber(value);
    if (isNaN(v) || Math.floor(v) !== v || v < 1 || v > 65535) {
        throw valueError("Registeraddress", "a whole number from 1 to 65535 " +
            "(it counts from 1: register 1 is Modbus address 0)", value);
    }
    return v;
}

// The baud rates of the Maya app, the only ones the board takes (the
// downlink of port 12 carries 16 bits, so 115200 is not set there).
var BAUD_RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600];

function requireBaud(value, with115200) {
    var baud = plainNumber(value);
    if (BAUD_RATES.indexOf(baud) < 0 && !(with115200 && baud === 115200)) {
        throw valueError("baud", "one of " + BAUD_RATES.join(", ") +
            (with115200 ? ", 115200" : ""), value);
    }
    return baud;
}

// Keys of a schedule that belong to one type only.
var SCHEDULE_TYPE_KEYS = { "onTime": 2, "offTime": 2, "threshold": 3, "min": 3, "max": 3,
    "sensorValue": 3, "condition": 3, "level": 3, "rs485Field": 3, "steps": 4 };
var SCHEDULE_TYPE_NAMES = ["", "regular", "cyclic", "trigger", "cyclic with steps"];

// A key of another schedule type is refused, not dropped.
function typeOnlyKeys(data, type) {
    for (var k in SCHEDULE_TYPE_KEYS) {
        if (hasKey(data, k) && SCHEDULE_TYPE_KEYS[k] !== type) {
            throw new Error(k + " is used only with alarmType " + SCHEDULE_TYPE_KEYS[k] +
                " (" + SCHEDULE_TYPE_NAMES[SCHEDULE_TYPE_KEYS[k]] + ")");
        }
    }
}

// The limits of a trigger: threshold with condition 0 / 1, min and max
// with condition 2; sensorValue is the older form and comes alone.
function triggerLimitKeys(data, condition) {
    var newForm = hasKey(data, "threshold") || hasKey(data, "min") || hasKey(data, "max");
    if (hasKey(data, "sensorValue") && newForm) {
        throw new Error("sensorValue is the older form of threshold: give it without threshold, min and max");
    }
    if (condition === 2 && hasKey(data, "threshold")) {
        throw new Error("threshold is not used with condition 2 (between): give min and max");
    }
    if (condition !== 2 && (hasKey(data, "min") || hasKey(data, "max"))) {
        throw new Error((hasKey(data, "min") ? "min" : "max") +
            " is used only with condition 2 (between): condition " + condition + " takes threshold");
    }
    if (!newForm && !hasKey(data, "sensorValue")) {
        // no limit at all: the reason names the keys of the document
        throw new Error(condition === 2 ?
            "min and max are missing: condition 2 (between) takes both, numbers from -21474836.48 to 21474836.47" :
            "threshold is missing: a number from -21474836.48 to 21474836.47");
    }
}

// Other names taken for a key, { other: key }: the spellings of the MS-L5-CT-X1
// codec.
var OTHER_NAMES = {
    "11": { "level": "condition" },
    "12": { "pairity": "parity" }
};

// The input a trigger watches: 1..20, or 101..104 (analog channel 1..4).
function scheduleInput(value) {
    var field = requireInt(value, "rs485Field", 1, 104);
    if (field > 20 && field < 101) {
        throw valueError("rs485Field", "1 to 20, or 101 to 104 (analog channel 1 to 4)", value);
    }
    return field;
}

// Type 4 (cyclic with steps): "steps", a list of 1 to 9 steps that run one
// after the other inside the window, then again from step 1. A step is
// {"relays": [relay numbers 1 to 8], "time": seconds 1 to 86400}: its
// relays are ON for its time, the others OFF ([] = all OFF for that time).
// At least one step must switch a relay. In three phase relay 1, 3, 5 and
// 7 are the START relays of motors 1 to 4 (the STOP relays are not used).
// 4 bytes a step: the relays as bits (bit 0 relay 1) and the seconds in 3
// bytes. The board empties the steps that are not given and puts the
// relays of all steps into relayStatus itself.
function pushSteps(bytes, steps) {
    if (!Array.isArray(steps) || steps.length < 1 || steps.length > 9) {
        throw valueError("steps", "a list of 1 to 9 steps, e.g. [{\"relays\":[1],\"time\":10}]", steps);
    }
    var all = 0;
    for (var i = 0; i < steps.length; i++) {
        var step = steps[i];
        var name = "steps, step " + (i + 1);
        if (step === null || typeof step !== "object" || Array.isArray(step)) {
            throw valueError(name, "{\"relays\":[relay numbers 1 to 8],\"time\":seconds}", step);
        }
        for (var k in step) {
            if (hasKey(step, k) && k !== "relays" && k !== "time") {
                throw new Error("\"" + k + "\" is not a key of " + name +
                    didYouMean(k, ["relays", "time"]) + ". Keys: relays, time");
            }
        }
        if (!Array.isArray(step.relays)) {
            throw valueError(name + ": relays", "a list of relay numbers 1 to 8 ([] = all OFF)", step.relays);
        }
        var mask = 0;
        for (var j = 0; j < step.relays.length; j++) {
            var bit = 1 << (requireInt(step.relays[j], name + ": relay", 1, 8) - 1);
            if (mask & bit) {
                throw new Error(name + ": relay " + plainNumber(step.relays[j]) + " is in relays twice");
            }
            mask |= bit;
        }
        var seconds = requireInt(step.time, name + ": time", 1, 86400);
        bytes.push(mask, (seconds >> 16) & 0xFF, (seconds >> 8) & 0xFF, seconds & 0xFF);
        all |= mask;
    }
    if (all === 0) {
        throw new Error("steps: at least one step must switch a relay ON (every step has relays [])");
    }
}

// =====================================================================
// MULTICAST AND FUOTA (FPorts 2 and 3)
// Put a board into a multicast group, take it out, read its group, and
// read the state of a firmware update over LoRaWAN (FUOTA):
//   FPort 3  {"port":3,"set":"multicast","address":"01:A2:B3:C4",
//             "networkKey":"<32 hex>","appKey":"<32 hex>"}
//            join, 37 bytes: 08, then the address (4 bytes), the network
//            session key (16) and the application session key (16) of
//            the group; colons and small letters allowed; the address
//            00000000 is no group
//   FPort 2  {"port":2,"cmd":"multicast","mcAddr":"01A2B3C4",
//             "mcNwkSKey":"<32 hex>","mcAppSKey":"<32 hex>"}
//            the same 37 bytes
//   FPort 2  {"port":2,"cmd":"multicastLeave"}    leave: 09
//   FPort 3  {"port":3,"read":"multicast"}        the text AT+MCAST
//   FPort 3  {"port":3,"do":"leave multicast"}    the text AT+MCAST=0
//   FPort 3  {"port":3,"read":"fuota"}            the text AT+OTA
//   FPort 3  {"port":3,"at":"AT+MCAST"}           one command of the
//            group as text: AT+MCAST, AT+MC, AT+MCADDR, AT+MCNWKSKEY,
//            AT+MCAPPSKEY (read or set) or AT+OTA (read only); its values
//            are checked as the board checks them
// Any other JSON on FPort 2 or 3 is refused, as on every port that is no
// command port. The board answers the join and the leave with its status
// uplink (FPort 2), the text commands with a text on FPort 3, NAME=value,
// which the decoder gives as { "NAME": "value" }.
// =====================================================================

// the commands of the group and of the update state, as text on FPort 3
var GROUP_AT = {
    "MCAST": "AT+MCAST, AT+MCAST=0 or AT+MCAST=<address>,<network key>,<application key>" +
        "[,<frequency Hz>,<data rate 0-15>], an address of 4 bytes and keys of 16 bytes in hex",
    "MC": "AT+MC=0 or AT+MC=<address>,<network key>,<application key>, an address of 4 bytes and " +
        "keys of 16 bytes in hex (AT+MC alone reads nothing)",
    "MCADDR": "AT+MCADDR, AT+MCADDR=0 or AT+MCADDR=<address, 4 bytes in hex>",
    "MCNWKSKEY": "AT+MCNWKSKEY or AT+MCNWKSKEY=<key, 16 bytes in hex>",
    "MCAPPSKEY": "AT+MCAPPSKEY or AT+MCAPPSKEY=<key, 16 bytes in hex>",
    "OTA": "AT+OTA, the state of the update (AT+OTA= is not taken by downlink)"
};

// Hex text of count bytes ("01A2B3C4", also "01:A2:B3:C4") -> bytes.
function pushHexBytes(bytes, text, count, name) {
    var what = count + " bytes in hex (" + (count * 2) + " hex digits)";
    var hex = typeof text === "string" ? text.replace(/[\s:-]/g, "") : "";
    if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== count * 2) {
        throw valueError(name, what, text);
    }
    for (var i = 0; i < count; i++) {
        bytes.push(parseInt(hex.substr(i * 2, 2), 16));
    }
}

// The join, 37 bytes: [08][address 4][network key 16][application key 16].
// names: the three keys of the JSON.
function joinBytes(data, names) {
    var mc = [0x08];
    pushHexBytes(mc, data[names[0]], 4, names[0]);
    pushHexBytes(mc, data[names[1]], 16, names[1]);
    pushHexBytes(mc, data[names[2]], 16, names[2]);
    if (mc[1] === 0 && mc[2] === 0 && mc[3] === 0 && mc[4] === 0) {
        throw new Error(names[0] + " 00000000 is no group");
    }
    return mc;
}

// value is word, in any capitals, spaces around it allowed
function isWord(value, word) {
    return typeof value === "string" && value.trim().toLowerCase() === word;
}

// count bytes in hex as the board reads them: two hex digits a byte, one
// ":", "-" or space allowed between two bytes
function isBoardHex(text, count) {
    return new RegExp("^[0-9A-Fa-f]{2}([:\\- ]?[0-9A-Fa-f]{2}){" + (count - 1) + "}$").test(text);
}

// a group address of 4 bytes that is not 00000000
function isGroupAddress(text) {
    return isBoardHex(text, 4) && !/^[0:\- ]+$/.test(text);
}

// The text of "at" when it is a command of the group or the update state,
// checked as the board checks it by downlink (else an error with the
// form); "" for any other text: then the JSON is no command of FPort 3.
function groupAtText(value) {
    var m = typeof value === "string" ? /^AT\+([A-Za-z]+)(\?|=\?|=(.*))?$/i.exec(value.trim()) : null;
    if (!m || !GROUP_AT.hasOwnProperty(m[1].toUpperCase())) {
        return "";
    }
    var name = m[1].toUpperCase();
    var set = m[3];
    var good;
    if (set === undefined) {
        good = name !== "MC";
    } else if (name === "OTA") {
        good = false;
    } else if (name === "MCNWKSKEY" || name === "MCAPPSKEY") {
        good = isBoardHex(set, 16);
    } else if (set === "0") {
        good = true;
    } else if (name === "MCADDR") {
        good = isBoardHex(set, 4);
    } else {
        var v = set.split(",");
        good = (v.length === 3 || (name === "MCAST" && v.length === 5)) &&
            isGroupAddress(v[0]) && isBoardHex(v[1], 16) && isBoardHex(v[2], 16) &&
            (v.length === 3 || (/^\d{9,10}$/.test(v[3]) && Number(v[3]) >= 100000000 &&
                Number(v[3]) <= 1000000000 && /^\d{1,2}$/.test(v[4]) && Number(v[4]) <= 15));
    }
    if (!good) {
        throw valueError("at", GROUP_AT[name], value);
    }
    return value.trim();
}

// The bytes of a multicast or FUOTA command on FPort 2 or 3.
function encodeGroup(data, port) {
    var noCommandPort = new Error("fPort " + pick(data.fPort, data.port) +
        " is not a controller command port (5 to 15, 17 to 19)");
    if (port === 2) {
        if (isWord(data.cmd, "multicast")) {
            checkKeys(data, "cmd \"multicast\"", ["cmd", "mcAddr", "mcNwkSKey", "mcAppSKey"]);
            return joinBytes(data, ["mcAddr", "mcNwkSKey", "mcAppSKey"]);
        }
        if (isWord(data.cmd, "multicastleave")) {
            checkKeys(data, "cmd \"multicastLeave\"", ["cmd"]);
            return [0x09];
        }
        throw noCommandPort;
    }
    var verbs = ["read", "set", "do", "at"];
    var given = [];
    var verb = "";
    var text = "";
    for (var i = 0; i < verbs.length; i++) {
        if (!hasKey(data, verbs[i])) {
            continue;
        }
        given.push(verbs[i]);
        var v = data[verbs[i]];
        var t = verbs[i] === "read" ? (isWord(v, "multicast") ? "AT+MCAST" : (isWord(v, "fuota") ? "AT+OTA" : "")) :
            verbs[i] === "do" ? (isWord(v, "leave multicast") ? "AT+MCAST=0" : "") :
            verbs[i] === "set" ? (isWord(v, "multicast") ? "join" : "") : groupAtText(v);
        if (t !== "" && verb === "") {
            verb = verbs[i];
            text = t;
        }
    }
    if (verb === "") {
        throw noCommandPort;
    }
    if (given.length > 1) {
        throw new Error("\"" + given.join("\" and \"") + "\" cannot come together: give one of them");
    }
    if (text === "join") {
        checkKeys(data, "set \"multicast\"", ["address", "networkKey", "appKey"], null, "set");
        return joinBytes(data, ["address", "networkKey", "appKey"]);
    }
    checkKeys(data, verb + " \"" + data[verb].trim() + "\"", [], null, verb);
    var bytes = [];
    for (var c = 0; c < text.length; c++) {
        bytes.push(text.charCodeAt(c));
    }
    return bytes;
}

function encodeDownlink(input) {
    var data = input ? input.data : undefined;
    if (data === null || typeof data !== "object" || Array.isArray(data)) {
        throw new Error("the downlink must be a JSON object, e.g. {\"fPort\":6,\"txTime\":300}");
    }
    var port = portOf(data);
    var bytes = [];
    if (port === 2 || port === 3) { // multicast and FUOTA, see encodeGroup()
        return { fPort: port, bytes: encodeGroup(data, port) };
    }
    if (!PORT_KEYS.hasOwnProperty(String(port))) {
        throw new Error("fPort " + pick(data.fPort, data.port) +
            " is not a controller command port (5 to 15, 17 to 19)");
    }
    // every key must be one of the port, then the values are checked
    checkKeys(data, "fPort " + port, PORT_KEYS[String(port)], OTHER_NAMES[String(port)]);

    switch (port) {
        case 5: // relay control
        case 7:
            var given = 0;
            var above2 = false;
            var k;
            for (k = 1; k <= 8; k++) {
                if (data["relay" + k] !== undefined) {
                    given++;
                    above2 = above2 || k > 2;
                }
            }
            if (given === 0) {
                throw new Error("relay1 ... relay8 are missing: give at least one relay, 0 off or 1 on");
            }
            if (!above2 && data.relay1 !== undefined && data.relay2 !== undefined) {
                // as MS-L5-CT-X1: one byte, bit 0 relay 1, bit 1 relay 2, it sets both
                bytes.push(requireInt(data.relay1, "relay1", 0, 1) |
                    (requireInt(data.relay2, "relay2", 0, 1) << 1));
            } else {
                // one byte per relay: 0 off, 1 on, 3 = not given, stays as it
                // is (one of relay1 / relay2 alone: 2 bytes)
                for (k = 1; k <= (above2 ? 8 : 2); k++) {
                    bytes.push(data["relay" + k] === undefined ? 0x03 :
                        requireInt(data["relay" + k], "relay" + k, 0, 1));
                }
            }
            break;

        case 6: // uplink interval: 2 bytes up to 65535 s, 4 bytes above,
                // up to 86400 s
            var txTime = requireInt(data.txTime, "txTime", 10, 86400);
            if (txTime > 65535) {
                pushUint32(bytes, txTime);
            } else {
                pushUint16(bytes, txTime);
            }
            break;

        case 8: // Modbus coil write
        case 9: // Modbus register write
            var count = requireInt(data.numberofreg, "numberofreg", 1, port === 8 ? 16 : 2);
            bytes.push(requireInt(data.slaveId, "slaveId", 1, 247), count);
            pushUint16(bytes, requireInt(data.address, "address", 0, 65535));
            if (count === 1) {
                pushUint16(bytes, requireInt(data.value, "value", -32768, 65535));
            } else {
                pushUint32(bytes, requireInt(data.value, "value", -2147483648, 4294967295));
            }
            break;

        case 10: // store a Modbus field
            var function10 = requireInt(data.functionCode, "functionCode", 1, 4);
            var type10 = requireInt(data.dataType, "dataType", 0, 7);
            bytes.push(
                requireInt(data.Field, "Field", 1, 20),
                requireInt(data.slaveId, "slaveId", 1, 247),
                function10,
                requireInt(data.Enable, "Enable", 0, 1),
                type10,
                requireParameters(data.numberOfParameters, function10, type10));
            pushUint16(bytes, requireRegister(data.Registeraddress));
            break;

        case 11: // store an alarm
            var alarmType = requireInt(data.alarmType, "alarmType", 1, 4);
            // a key of another type is refused, not dropped
            typeOnlyKeys(data, alarmType);
            bytes.push(requireInt(data.index, "index", 0, 9));
            var start = requireSeconds(data.startTime, "startTime");
            var stop = requireSeconds(data.stopTime, "stopTime");
            if (start === stop) {
                // MS-L5-CT-X1: a window of one second; this board refuses it
                throw new Error("startTime and stopTime cannot be the same (all day: 0 and 86400)");
            }
            pushUint32(bytes, start);
            pushUint32(bytes, stop);
            // type 4 with steps: relayStatus may be left out (0), the board
            // sets it from the steps; without steps only the window, days
            // and enable change and the stored steps stay
            var withSteps = alarmType === 4 && hasKey(data, "steps");
            bytes.push(
                requireInt(data.dayData, "dayData", 0, 127),
                (withSteps && !hasKey(data, "relayStatus")) ? 0 :
                    requireInt(data.relayStatus, "relayStatus", 0, 255),
                alarmType,
                requireInt(data.enable, "enable", 0, 1));
            if (alarmType === 2) { // cyclic
                var onSeconds = requireInt(data.onTime, "onTime", 0, 86400);
                var offSeconds = requireInt(data.offTime, "offTime", 0, 86400);
                pushUint32(bytes, onSeconds);
                pushUint32(bytes, offSeconds);
                if (onSeconds + offSeconds === 0) {
                    throw new Error("onTime and offTime cannot both be 0");
                }
            } else if (alarmType === 3) { // trigger
                var condition = requireInt(pick(data.condition, data.level), "condition", 0, 2);
                var field = scheduleInput(data.rs485Field);
                triggerLimitKeys(data, condition);
                if (data.threshold !== undefined || data.min !== undefined ||
                    data.max !== undefined) {
                    // limits x 100 with sign, between with the user's Min
                    // and Max (23 bytes)
                    var low, high = 0;
                    if (condition === 2) {
                        low = requireHundredths(data.min, "min");
                        high = requireHundredths(data.max, "max");
                        if (low > high) {
                            throw new Error("min cannot be above max");
                        }
                    } else {
                        low = requireHundredths(data.threshold, "threshold");
                    }
                    pushUint32(bytes, low);
                    bytes.push(condition, field);
                    pushUint32(bytes, high);
                } else {
                    // older format (19 bytes): whole-number threshold,
                    // condition 2 between the fixed limits 10 and 40
                    pushUint32(bytes, requireInt(data.sensorValue, "sensorValue", -2147483648, 4294967295));
                    bytes.push(condition, field);
                }
            } else if (withSteps) { // cyclic with steps
                pushSteps(bytes, data.steps);
            }
            break;

        case 12: // RS485 baud rate and parity
            // The controller takes the baud rate as 16 bits, so 115200
            // cannot be set with this downlink.
            pushUint16(bytes, requireBaud(data.baud, false));
            bytes.push(requireInt(pick(data.pairity, data.parity),
                data.pairity !== undefined ? "pairity" : "parity", 0, 2));
            break;

        case 13: // read a register now
            var function13 = requireInt(data.functionCode, "functionCode", 1, 4);
            var type13 = requireInt(data.dataType, "dataType", 0, 7);
            bytes.push(
                requireInt(data.slaveId, "slaveId", 1, 247),
                function13,
                type13,
                requireParameters(data.numberOfParameters, function13, type13));
            pushUint16(bytes, requireRegister(data.Registeraddress));
            break;

        case 14: // read an alarm back
            bytes.push(requireInt(data.index, "index", 0, 9));
            break;

        case 15: // read a Modbus field back
            bytes.push(requireInt(data.index, "index", 1, 20));
            break;

        case 17: // ADR
            bytes.push(requireInt(data.adr, "adr", 0, 1));
            break;

        case 18: // message type
            bytes.push(requireInt(data.msgtype, "msgtype", 0, 1));
            break;

        case 19: // ADR, SF and message type; the SF goes out as it is
            bytes.push(
                requireInt(data.adr, "adr", 0, 1),
                requireInt(data.sf, "sf", 7, 12),
                requireInt(data.msgtype, "msgtype", 0, 1));
            break;

        default:
            break;
    }
    return {
        fPort: port,
        bytes: bytes
    };
}

/*
 * Changes from V5.0
 *  1. Decode() for the Milesight gateway passed the byte array where an
 *     object was expected and failed on every uplink.
 *  2. decodeUplink() read input.port, which does not exist: uplinkPort was
 *     always empty. It is input.fPort.
 *  3. Undeclared variables: byteIndex and fieldIndex are errors only where
 *     a codec runs in strict mode (the user's ChirpStack ran V5.0 fine);
 *     numberofreg and fieldNames made the port 9 response and the MacSense
 *     trigger and sample frames fail everywhere.
 *  4. Controller boot frame: the controller sends the hardware version
 *     first and the firmware version second; FR and HW were swapped.
 *     TDCM is the uplink interval in seconds, not milliseconds.
 *  5. Controller periodic frame: deviceinfo.battery was the relay 2 byte
 *     divided by 10. Controllers have no battery; the key is left out.
 *  6. Modbus write response: the value is taken as 2 or 4 bytes from the
 *     frame length. With more than one register V5.0 read 4 bytes while
 *     the controller sends 2, which also broke the time stamp.
 *  7. Port 13 response: the time stamp was read from the data bytes.
 *  8. Analog alarm frame, level set point: wrote into an object that did
 *     not exist.
 *  9. Time stamps are read unsigned.
 * 10. Encoder: port 7 added; values are checked against the ranges the
 *     firmware accepts; an unknown port raises an error instead of an
 *     empty downlink; "parity" and "level" are accepted as well as
 *     "pairity" and "condition".
 * 11. getSensorData() no longer cuts the caller's byte array.
 * 12. Boot frame: FR and HW are plain numbers, "1.0.0", as in the SHT40
 *     codec. V5.0 wrote each byte as two hex digits, "01.00.00".
 * 13. Port 6 (14 Oct 2026): txTime up to 86400 s. Above 65535 s the
 *     encoder sends 4 bytes and the response carries 4 bytes; up to
 *     65535 s nothing changes, so older firmware still works.
 * 14. Relay event uplink on FPort 4 (15 Oct 2026): decoded as relayEvent
 *     (relay states, what changed, cause, schedule slot and type).
 * 15. Relay event reasons (19 Oct 2026): a 36-byte event adds
 *     relay1Reason / relay2Reason for each relay that changed, and for a
 *     trigger schedule relay1Trigger / relay2Trigger (field, condition,
 *     value, threshold). A relay that went OFF names the schedule that
 *     held it ON. 14-byte events from older firmware decode as before.
 *
 * Changes in V5.2 to V5.4 that are still in this file (MS-L3-CT-X2: 8
 * relays, 4 analog inputs), as on the MS-L5-CT-X1 board unless it says otherwise
 * 16. Port 6: txTime from 10 s.
 * 17. Trigger limits x 100 with sign: encoder port 11 threshold, or min and
 *     max with condition 2 (23 bytes); sensorValue sends the older 19-byte
 *     form. The 31-byte port 11 / 14 response decodes sensorValue as the
 *     real value and, for level 2, min and max; the relay event gives a
 *     between trigger's min and max.
 * 18. ADR and message type: encoder ports 17 (adr), 18 (msgtype) and 19
 *     (adr, sf, msgtype); the echo on the same FPort decodes as
 *     lorawanConfig.
 * 19. Responses come on the FPort of the downlink; a response frame
 *     (02 02 ...) decodes the same on every FPort.
 * 20. MS-L3-CT-X2, device type 4: one periodic frame with the 4 analog
 *     inputs (analogData channel_a ... channel_d: disabled, current in mA
 *     or voltage in V with 3 decimals as MS-L5-CT-X1, or digital level), the Modbus fields
 *     (field1 ... field20) and the controller block; the boot frame carries
 *     type 4 as well. Relays 3-8 travel in 3 bytes [D7][C0 | relays 3-7]
 *     [C0 | relay 8] in front of the controller block and decode as
 *     controller.r3Status ... r8Status.
 * 21. MS-L3-CT-X2, encoder ports 5 / 7: relay3 ... relay8 send one byte per
 *     relay (8 bytes); a relay not given stays as it is (03).
 * 22. MS-L3-CT-X2, schedules (port 11 store, port 14 read back): relayStatus
 *     0 relay 1, 1 relay 2, 2 both as MS-L5-CT-X1; 3 to 255 a bit mask of relays
 *     1-8 (bit 0 = relay 1; 4 = relay 3; 12 = relays 3 + 4). rs485Field
 *     101-104 = analog channel 1-4.
 * 23. MS-L3-CT-X2, relay event (port 4), 46 bytes: relay3 ... relay8 (0 / 1)
 *     and relay3Changed ... relay8Changed added to the MS-L5-CT-X1 names.
 *
 * MS-L5-CT-X1 format only (27 Nov 2026, MS-L3-CT-X2 firmware V1.0.0 of 27 Nov 2026)
 * 24. Encoder: the JSON of the MS-L5-CT-X1 codec V5.1 on ports 5 to 15 and 17
 *     to 19 gives the same bytes as on the MS-L5-CT-X1 board: key names and
 *     numbers only (fPort, relay1, txTime, index, startTime, stopTime,
 *     dayData, relayStatus, alarmType, enable, onTime, offTime, threshold,
 *     min, max, sensorValue, condition, rs485Field, Field, slaveId,
 *     functionCode, Enable, dataType, numberOfParameters, Registeraddress,
 *     numberofreg, address, value, baud, parity, adr, sf, msgtype). Every other key name, every word in place of a
 *     number and every list in place of a number was taken out.
 * 25. Port 5 / 7: relay1 and relay2 together go out as the MS-L5-CT-X1 byte (bit 0
 *     relay 1, bit 1 relay 2). Port 5 response of 10 bytes, as MS-L5-CT-X1:
 *     applicationType and the relays as bits, relay1 ... relay8 (0 / 1);
 *     the 14-byte response of older firmware still decodes.
 * 26. Port 8: one coil is written with value 65280 (ON) or 0 (OFF); several
 *     coils with numberofreg 2 to 16 and value as bits (bit 0 = first
 *     coil). Port 9: numberofreg 1 (16-bit value) or 2 (32-bit value). The
 *     response gives value.
 * 27. Ports 10 / 13 / 15: Registeraddress is 1-based (the board asks
 *     register - 1), dataType 0 to 7 (6 uint32 CDAB, 7 uint32); the port 10
 *     / 15 response has the MS-L5-CT-X1 keys only (field, slaveId, functionCode,
 *     enable, dataType, numberOfResistors, address). Port 13 response for
 *     coils: one value per 8 coils, bit 0 = the first coil.
 * 28. Port 11: dayData 0 to 127 (127 = every day, 0 = never, as MS-L5-CT-X1),
 *     alarmType 1 to 3; startTime = stopTime is refused, as the board does
 *     (MS-L5-CT-X1: a window of one second). Port 12: parity 0 none, 1 odd, 2 even,
 *     baud from the list of the Maya app. Ports 14 and 15: index.
 * 29. Decoder: the output has the MS-L5-CT-X1 objects and keys only (boot,
 *     deviceinfo, devicedata, responce, relayEvent,
 *     lorawanConfig). Periodic frame: field1 ... field20,
 *     analogData channel_a ... channel_d, controller appType, r1Status ...
 *     r8Status, or in three phase status (relay 1) and r3Status ...
 *     r8Status.
 * 30. Encoder: a value must be a number (or the same number as text). A
 *     list, true / false or a word in place of a number is refused; before,
 *     a one-item list such as [3] was read as 3.
 * 31. Periodic frame, analog channels: current (mA) and voltage (V) with 3
 *     decimals, raw / 1000, as the MS-L5-CT-X1 codec (before: 0.1 mA and 0.01 V).
 *
 * Check of every key (28 Nov 2026)
 * 32. Encoder: a JSON that does not fit is refused with the reason, the key
 *     and what is allowed: no fPort, an fPort that is no command port, a key
 *     that is not known, written wrong or not used by the command (before,
 *     such a key was dropped without a word), a key that is missing, a
 *     value of the wrong kind and a value out of range. A JSON that was
 *     right before gives the same bytes.
 * 33. Port 11: a startTime / stopTime text such as "0600" or "06.00" is
 *     refused, not read as 600 or 6 seconds. A trigger with no limit is
 *     refused with the key to add: threshold, or min and max with
 *     condition 2 (before: sensorValue).
 *
 * Motors by number (3 Dec 2026, MS-L3-CT-X2)
 * 34. Periodic frame in three phase: controller motor1 ... motor4, 1 after
 *     START, 0 after STOP (before: status for motor 1, r3Status ...
 *     r8Status for the relays). Single phase and the MS-L5-CT-X1 board as before.
 * 35. Relay event (port 4) in three phase: motor1 ... motor4 as well, 1 ON,
 *     0 OFF (before: motor "START" / "STOP").
 *
 * Schedule type 4 (5 Dec 2026, MS-L3-CT-X2)
 * 36. Port 11: alarmType 1 to 4. Type 4, cyclic with steps: "steps", 1 to 9
 *     steps {"relays": [1 to 8], "time": 1 to 86400 s}, 4 bytes each after
 *     the 13 bytes (relayStatus may then be left out); without steps the
 *     13 bytes alone, the stored steps stay. The port 11 / 14 answer adds
 *     the steps in use, decoded as steps. Types 1 to 3 as before.
 *
 * Multicast and FUOTA (8 Dec 2026, MS-L3-CT-X2)
 * 37. Encoder: the multicast and FUOTA commands on FPorts 2 and 3 again,
 *     in the JSON of before 3 Dec 2026: join (37 bytes 08 + address +
 *     keys, FPort 3 "set" "multicast" or FPort 2 "cmd" "multicast"),
 *     leave (FPort 2 09, FPort 3 AT+MCAST=0), read the group (AT+MCAST),
 *     read the update state (AT+OTA), and the commands of the group
 *     as text in "at". Any other JSON on FPorts 2 and 3 is refused as before.
 * 38. Decoder: the text answers of these commands on FPort 3 (MCAST, MC,
 *     MCADDR, MCNWKSKEY, MCAPPSKEY, OTA, and ATZ of a restart) by their
 *     name, { "MCAST": "1,00:76:E7:E5,0,255" }; any other text gives
 *     nothing, as before.
 */
