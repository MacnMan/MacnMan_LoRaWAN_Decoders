# Pressure, Level & Temperature Sensor - MY-L1-LPS28-X1

For more detailed information, please visit [Macnman Official Website](https://macnman.com/docs/category/lorawan)

## Codec

|      PLATFORM      | FILE                                                                   | FUNCTIONS                     |
| :----------------: | ---------------------------------------------------------------------- | ----------------------------- |
| The Things Network | [MY_L1_LPS28_X1_TTN.js](Decoder/MY_L1_LPS28_X1_TTN.js)                 | decodeUplink / encodeDownlink |
|   ChirpStack v4    | [MY_L1_LPS28_X1_Chirpstack.js](Decoder/MY_L1_LPS28_X1_Chirpstack.js)   | decodeUplink / encodeDownlink |
| Milesight Gateway  | [MY_L1_LPS28_X1_Milesight.js](Decoder/MY_L1_LPS28_X1_Milesight.js)     | Decode / Encode               |
|   Downlink only    | [MY_L1_LPS28_X1_Encoder.js](Encoder/MY_L1_LPS28_X1_Encoder.js)         | encodeDownlink                |

Each platform file holds both the uplink decoder and the downlink encoder.

## Payload

```
+-------------------------------------------------------------+
|              DEVICE UPLINK / DOWNLINK PAYLOAD               |
+-------------+-----------------------------------------------+
|    FPORT    |                    PAYLOAD                    |
+-------------+-------------------------+---------+-----------+
| frame type  |          DATA           | BATTERY |    UTC    |
|             |         N Bytes         | 1 Byte  |  4 Bytes  |
+-------------+-------------------------+---------+-----------+
```

The FPort tells the frame type. All multi-byte values are big-endian (MSB first). Most uplinks end with the battery level and the UTC time; downlinks carry the DATA only.

Values: **pressure** in hPa and **level** in cm are sent as uint16 × 10 (0.1 steps), **temperature** in °C as int16 × 100 (0.01 steps). The decoded JSON names the unit next to the values: `sensorInfo.units` in heartbeat and sampling frames (`{ "pressure": "hPa", "level": "cm", "temperature": "°C" }`), `unit` in trigger frames and trigger Config ACKs.

Level is the liquid height above the sensor: (pressure − zero-level pressure) ÷ (density × g), water by default (1 hPa ≈ 1.02 cm). Set the zero with the `AT+LEVELZERO` command while the sensor is at the bottom of the empty tank; until then the first reading after power-on counts as 0 cm.

### Attribute

|   CHANNEL   |    FPORT    | LENGTH | DESCRIPTION                                                                                                                                                                                                         |
| :---------: | :---------: | :----: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Device Info |    0x05     |   10   | firmware_version(3B) + hardware_version(3B) + utc(4B)<br/>firmware_version, e.g. 010000 -> v1.0.0<br/>hardware_version, e.g. 020000 -> v2.0.0<br/>sent once after every join; the time in this frame may not be synced yet |
| Config ACK  | 0x10 - 0x15, 0x18 | 1 - 10 | setting(N bytes) + battery(1B)<br/>sent on the same FPort as the downlink, with the setting now stored (same bytes as the [Downlink](#downlink) command)<br/>0x18: battery(1B) only - 100 after the [New Battery](#downlink) downlink |

### Telemetry

|  CHANNEL  | FPORT |     LENGTH      | DESCRIPTION                                                                                                                                                                                                                                       |
| :-------: | :---: | :-------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Heartbeat | 0x02  |       12        | error(1B) + pressure(2B) + level(2B) + temperature(2B) + battery(1B) + utc(4B)<br/>error, values: (0: ok, 1: sensor read failed)<br/>pressure, unit: hPa, uint16 / 10<br/>level, unit: cm, uint16 / 10<br/>temperature, unit: °C, int16 / 100<br/>battery, unit: %<br/>utc, unit: s (Unix time, UTC) |
| Sampling  | 0x03  | 7 + 2n / 7 + 4n | count(1B) + param(1B) + sample(2B or 4B) × n + battery(1B) + utc(4B)<br/>count, range: 2 - 12<br/>param, values: (0: pressure, 1: level, 2: both = pressure + level, 3: temperature)<br/>sample: pressure(2B, uint16 / 10) and / or level(2B, uint16 / 10), pressure first when both, or temperature(2B, int16 / 100), oldest first |
|  Trigger  | 0x04  |       14        | trig(1B) + param(1B) + event(1B) + value(2B) + min(2B) + max(2B) + battery(1B) + utc(4B)<br/>trig, values: (1, 2)<br/>param, values: (0: pressure, 1: level, 2: temperature)<br/>event, values: (0: CLEAR, 1: ALARM)<br/>value, min, max: pressure / level uint16 / 10, temperature int16 / 100 |

## Downlink

Put the FPort in the JSON as `"port"` and send the downlink on the same FPort.

|      CHANNEL       |   FPORT   | LENGTH | DESCRIPTION                                                                                                                                                                                                                 |
| :----------------: | :-------: | :----: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reporting Interval | 0x10 (16) |   4    | interval(4B)<br/>interval, unit: s, range: 60 - 86399                                                                                                                                                                        |
|        ADR         | 0x11 (17) |   1    | adr(1B)<br/>adr, values: (0: off, 1: on)<br/>the device restarts to apply                                                                                                                                                   |
|    Message Type    | 0x12 (18) |   1    | msgtype(1B)<br/>msgtype, values: (0: unconfirmed, 1: confirmed)                                                                                                                                                             |
|    Message Info    | 0x13 (19) |   3    | adr(1B) + sf(1B) + msgtype(1B)<br/>sf, range: 7 - 12, used when ADR is off (DR = 12 - SF)<br/>the device restarts to apply                                                                                                   |
|      Trigger       | 0x14 (20) |   9    | trig(1B) + param(1B) + min(2B) + max(2B) + checktime(2B) + enable(1B)<br/>trig, values: (1, 2)<br/>param, values: (0: pressure, 1: level, 2: temperature)<br/>min, max: pressure hPa × 10 (range 260 - 1260 hPa), level cm × 10 (range 0 - 1019.7 cm), temperature °C × 100 (range -30 - 80 °C)<br/>checktime, unit: s, range: 5 - 65535<br/>enable, values: (0: off, 1: on) |
|      Sampling      | 0x15 (21) |   3    | param(1B) + count(1B) + enable(1B)<br/>param, values: (0: pressure, 1: level, 2: both = pressure + level, 3: temperature)<br/>count, range: 2 - 12<br/>enable, values: (0: off, 1: on)                                                                       |
|    New Battery     | 0x18 (24) |   1    | battery(1B)<br/>battery, value: 100 (0x64) only, any other value is ignored<br/>sets the battery level back to 100 % after the battery has been replaced; reboots and factory resets keep the battery level |

## Example

### Uplink

```json
// FPort 2: 00 266D 01F7 0A02 62 6ABCDDA0
{
    "type": "heartbeat",
    "deviceInfo": {
        "fPort": 2,
        "battery": 98,
        "unixUTC": 1790762400,
        "timeUTC": "2026-09-30T10:00:00Z",
        "timeIST": "2026-09-30T15:30:00+05:30"
    },
    "sensorInfo": {
        "pressure": 983.7,
        "level": 50.3,
        "temperature": 25.62,
        "units": { "pressure": "hPa", "level": "cm", "temperature": "°C" }
    }
}

// FPort 3: 03 02 266D01F7 266F01F9 267101FB 61 6ABCDDA0
{
    "type": "sampling",
    "deviceInfo": {
        "fPort": 3,
        "battery": 97,
        "unixUTC": 1790762400,
        "timeUTC": "2026-09-30T10:00:00Z",
        "timeIST": "2026-09-30T15:30:00+05:30"
    },
    "sensorInfo": {
        "param": "both",
        "count": 3,
        "units": { "pressure": "hPa", "level": "cm" },
        "samples": [
            { "pressure": 983.7, "level": 50.3 },
            { "pressure": 983.9, "level": 50.5 },
            { "pressure": 984.1, "level": 50.7 }
        ]
    }
}

// FPort 3: 03 01 01F7 01F9 01FB 61 6ABCDDA0
{
    "type": "sampling",
    "deviceInfo": {
        "fPort": 3,
        "battery": 97,
        "unixUTC": 1790762400,
        "timeUTC": "2026-09-30T10:00:00Z",
        "timeIST": "2026-09-30T15:30:00+05:30"
    },
    "sensorInfo": {
        "param": "level",
        "count": 3,
        "units": { "level": "cm" },
        "samples": [
            { "level": 50.3 },
            { "level": 50.5 },
            { "level": 50.7 }
        ]
    }
}

// FPort 4: 01 00 01 27A9 251C 2774 5A 6ABCDDA0
{
    "type": "trigger",
    "deviceInfo": {
        "fPort": 4,
        "battery": 90,
        "unixUTC": 1790762400,
        "timeUTC": "2026-09-30T10:00:00Z",
        "timeIST": "2026-09-30T15:30:00+05:30",
        "trigNum": 1,
        "event": "ALARM"
    },
    "sensorInfo": { "param": "pressure", "value": 1015.3, "min": 950, "max": 1010, "unit": "hPa" }
}

// FPort 4: 02 01 00 0384 0064 05DC 5A 6ABCDDA0
{
    "type": "trigger",
    "deviceInfo": {
        "fPort": 4,
        "battery": 90,
        "unixUTC": 1790762400,
        "timeUTC": "2026-09-30T10:00:00Z",
        "timeIST": "2026-09-30T15:30:00+05:30",
        "trigNum": 2,
        "event": "CLEAR"
    },
    "sensorInfo": { "param": "level", "value": 90, "min": 10, "max": 150, "unit": "cm" }
}

// FPort 4: 02 02 01 109A FC18 0FA0 5A 6ABCDDA0
{
    "type": "trigger",
    "deviceInfo": {
        "fPort": 4,
        "battery": 90,
        "unixUTC": 1790762400,
        "timeUTC": "2026-09-30T10:00:00Z",
        "timeIST": "2026-09-30T15:30:00+05:30",
        "trigNum": 2,
        "event": "ALARM"
    },
    "sensorInfo": { "param": "temperature", "value": 42.5, "min": -10, "max": 40, "unit": "°C" }
}

// FPort 5: 010000 020000 0000000C   (clock not synced yet: 12 s after start-up)
{
    "type": "boot",
    "deviceInfo": {
        "fPort": 5,
        "unixUTC": 12,
        "timeUTC": "1970-01-01T00:00:12Z",
        "timeIST": "1970-01-01T05:30:12+05:30",
        "Firmware Version": "1.0.0",
        "Hardware Version": "2.0.0"
    }
}

// FPort 20: 01 00 251C 2774 003C 01 62
{
    "type": "config_ack",
    "configAck": {
        "appliedPort": 20,
        "feature": "trigger",
        "trig": 1,
        "param": "pressure",
        "min": 950,
        "max": 1010,
        "unit": "hPa",
        "checktime": 60,
        "enable": "ENABLED",
        "battery": 98
    }
}

// FPort 21: 02 06 01 62
{
    "type": "config_ack",
    "configAck": {
        "appliedPort": 21,
        "feature": "sampling",
        "param": "both",
        "count": 6,
        "enable": "ENABLED",
        "battery": 98
    }
}

// FPort 24: 64
{
    "type": "config_ack",
    "configAck": {
        "appliedPort": 24,
        "feature": "battery_reset",
        "battery": 100
    }
}
```

### Downlink

```json
// FPort 16: 00000258
{ "port": 16, "interval": 600 }

// FPort 17: 01
{ "port": 17, "adr": 1 }

// FPort 18: 01
{ "port": 18, "msgtype": 1 }

// FPort 19: 000901
{ "port": 19, "adr": 0, "sf": 9, "msgtype": 1 }

// FPort 20: 0100251C2774003C01
{ "port": 20, "trig": 1, "param": 0, "min": 950.0, "max": 1010.0, "checktime": 60, "enable": 1 }

// FPort 20: 0201006405DC003C01
{ "port": 20, "trig": 2, "param": 1, "min": 10.0, "max": 150.0, "checktime": 60, "enable": 1 }

// FPort 21: 010601
{ "port": 21, "param": 1, "count": 6, "enable": 1 }

// FPort 21: 020601
{ "port": 21, "param": 2, "count": 6, "enable": 1 }

// FPort 20: 0202FC180FA0001E01
{ "port": 20, "trig": 2, "param": 2, "min": -10.00, "max": 40.00, "checktime": 30, "enable": 1 }

// FPort 21: 030601
{ "port": 21, "param": 3, "count": 6, "enable": 1 }

// FPort 24: 64
{ "port": 24, "battery": 100 }
```
