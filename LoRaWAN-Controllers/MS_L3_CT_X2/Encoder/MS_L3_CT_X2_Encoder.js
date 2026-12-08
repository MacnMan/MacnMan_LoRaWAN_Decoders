// ===================================================================
// MacSet MS-L3-CT-X2 relay controller (8 relays) - standalone DOWNLINK
// ENCODER. Codec V5.4. The same JSON keys and checks as the codec files
// in ../Decoder (those also hold this encoder, with the uplink decoder).
// Put the FPort in the JSON as "fPort" (or "port") and send the downlink
// on that same FPort. encodeDownlink(input) returns { fPort, bytes }; a
// value out of range raises an error instead of sending a bad downlink.
// The device runs in Class C: set the device profile to Class C too.
// The JSON is that of the MS-L5-CT-X1 board and gives the same
// bytes; ports 5 / 7 also take relay3 ... relay8.
//
// Examples, JSON -> downlink bytes (hex):
//   5  relay 1 ON, relay 2 OFF (one byte, as MS-L5-CT-X1)
//      {"fPort":5,"relay1":1,"relay2":0}
//      -> 01
//   5  one relay (a relay not given stays as it is: 03)
//      {"fPort":5,"relay3":1}
//      -> 03 03 01 03 03 03 03 03
//   5  several relays (1 ON, 2 OFF, 5 ON)
//      {"fPort":5,"relay1":1,"relay2":0,"relay5":1}
//      -> 01 00 03 03 01 03 03 03
//   5  three phase: START on relay 1, 3, 5, 7
//      {"fPort":5,"relay1":1,"relay3":1,"relay5":1,"relay7":1}
//      -> 01 03 01 03 01 03 01 03
//   6  uplink interval
//      {"fPort":6,"txTime":300}
//      -> 01 2C
//   6  uplink interval above 65535 s
//      {"fPort":6,"txTime":86400}
//      -> 00 01 51 80
//   7  relays, no answer
//      {"fPort":7,"relay1":1,"relay2":1}
//      -> 03
//   8  Modbus coil write, one coil ON
//      {"fPort":8,"slaveId":1,"numberofreg":1,"address":5,"value":65280}
//      -> 01 01 00 05 FF 00
//   8  four coils: ON, OFF, ON, OFF
//      {"fPort":8,"slaveId":1,"numberofreg":4,"address":0,"value":5}
//      -> 01 04 00 00 00 00 00 05
//   9  Modbus register write, one register
//      {"fPort":9,"slaveId":1,"numberofreg":1,"address":16,"value":1234}
//      -> 01 01 00 10 04 D2
//   9  two registers, one 32-bit value
//      {"fPort":9,"slaveId":1,"numberofreg":2,"address":16,"value":70000}
//      -> 01 02 00 10 00 01 11 70
//  10  store a Modbus field
//      {"fPort":10,"Field":1,"slaveId":1,"functionCode":3,"Enable":1,"dataType":4,"numberOfParameters":1,"Registeraddress":101}
//      -> 01 01 03 01 04 01 00 65
//  11  regular schedule, relay 1, 06:00-18:00, every day
//      {"fPort":11,"index":0,"startTime":21600,"stopTime":64800,"dayData":127,"relayStatus":0,"alarmType":1,"enable":1}
//      -> 00 00 00 54 60 00 00 FD 20 7F 00 01 01
//  11  cyclic schedule, relay 2, Monday to Friday
//      {"fPort":11,"index":1,"startTime":28800,"stopTime":43200,"dayData":62,"relayStatus":1,"alarmType":2,"enable":1,"onTime":300,"offTime":600}
//      -> 01 00 00 70 80 00 00 A8 C0 3E 01 02 01 00 00 01 2C 00 00 02 58
//  11  regular schedule, relay 3 (relayStatus 4)
//      {"fPort":11,"index":5,"startTime":21600,"stopTime":64800,"dayData":127,"relayStatus":4,"alarmType":1,"enable":1}
//      -> 05 00 00 54 60 00 00 FD 20 7F 04 01 01
//  11  trigger, relay 1 while field 1 is above 50
//      {"fPort":11,"index":3,"startTime":0,"stopTime":86400,"dayData":127,"relayStatus":0,"alarmType":3,"enable":1,"threshold":50,"condition":0,"rs485Field":1}
//      -> 03 00 00 00 00 00 01 51 80 7F 00 03 01 00 00 13 88 00 01 00 00 00 00
//  11  trigger between min and max, relay 2, field 2
//      {"fPort":11,"index":4,"startTime":0,"stopTime":86400,"dayData":127,"relayStatus":1,"alarmType":3,"enable":1,"min":10.5,"max":40,"condition":2,"rs485Field":2}
//      -> 04 00 00 00 00 00 01 51 80 7F 01 03 01 00 00 04 1A 02 02 00 00 0F A0
//  11  cyclic with steps: relay 1 10 s, relay 2 10 s, all OFF 5 s, in turn
//      {"fPort":11,"index":3,"startTime":21600,"stopTime":64800,"dayData":127,"alarmType":4,"enable":1,"steps":[{"relays":[1],"time":10},{"relays":[2],"time":10},{"relays":[],"time":5}]}
//      -> 03 00 00 54 60 00 00 FD 20 7F 00 04 01 01 00 00 0A 02 00 00 0A 00 00 00 05
//  12  RS485 9600 baud, no parity
//      {"fPort":12,"baud":9600,"parity":0}
//      -> 25 80 00
//  13  read a register now
//      {"fPort":13,"slaveId":1,"functionCode":3,"dataType":4,"numberOfParameters":1,"Registeraddress":101}
//      -> 01 03 04 01 00 65
//  14  read a schedule back
//      {"fPort":14,"index":0}
//      -> 00
//  15  read a Modbus field back
//      {"fPort":15,"index":1}
//      -> 01
//  17  ADR
//      {"fPort":17,"adr":1}
//      -> 01
//  18  message type
//      {"fPort":18,"msgtype":0}
//      -> 00
//  19  ADR + SF + message type
//      {"fPort":19,"adr":0,"sf":10,"msgtype":0}
//      -> 00 0A 00
// ===================================================================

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
