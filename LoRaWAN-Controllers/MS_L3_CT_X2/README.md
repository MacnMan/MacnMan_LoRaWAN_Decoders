# LoRaWAN Relay Controller - MS-L3-CT-X2

![MS-L3-CT-X2](MS_L3_CT_X2.png)

For more detailed information, please visit [Macnman Official Website](https://macnman.com/docs/category/lorawan)

MacSet LoRaWAN relay controller: 8 relay outputs (NO / C / NC), RS485 Modbus RTU master (up to 20 fields) **and** 4 analog inputs A1-A4 (4-20 mA, 0-10 V, digital), 10 relay schedules (regular, cyclic, Delay cyclic, trigger), powered from 12 - 24 V DC, LoRaWAN Class C, bands AS923, AU915, EU868, IN865 (default) and US915.

## Codec

|      PLATFORM      | FILE                                                           | FUNCTIONS                     |
| :----------------: | -------------------------------------------------------------- | ----------------------------- |
| The Things Network | [MS_L3_CT_X2_TTN.js](Decoder/MS_L3_CT_X2_TTN.js)               | decodeUplink / encodeDownlink |
|   ChirpStack v4    | [MS_L3_CT_X2_Chirpstack.js](Decoder/MS_L3_CT_X2_Chirpstack.js) | decodeUplink / encodeDownlink |
| Milesight Gateway  | [MS_L3_CT_X2_Milesight.js](Decoder/MS_L3_CT_X2_Milesight.js)   | Decode / Encode               |
|   Downlink only    | [MS_L3_CT_X2_Encoder.js](Encoder/MS_L3_CT_X2_Encoder.js)       | encodeDownlink                |

This is the Macnman LoRaWAN codec V5.4 for controllers and nodes. The key names are the same as in V5.0, spelling included (`protocall`, `responce`, `SUCCSESS`), so existing dashboards keep working.

The board sends the 4 analog inputs, the Modbus fields and relays 1-8 in one periodic frame (device type 4). The decoded names are those of the MS-L5-CT-X1 board, continued for 8 relays and 4 analog channels: `devicedata.analogData` (`channel_a` ... `channel_d`), `devicedata.field1` ... `field20` and `devicedata.controller` (`appType`, `r1Status` ... `r8Status`; in Three phase `motor1` ... `motor4`, 1 after START, 0 after STOP). A command answer is `responce`, a relay event `relayEvent`.

Each platform file holds the uplink decoder and the downlink encoder, and all three give the same output. The TTN and Milesight files read floats without `DataView`, so they also run on the gateway's older JavaScript engine. On the Milesight gateway paste the whole file into **both** the decoder box and the encoder box; the JSON for `Encode` may leave out `"fPort"`, the FPort of the downlink is used. The `Encoder` file is the same downlink encoder on its own, with an example for every FPort (JSON and the bytes it sends).

The device runs in **Class C**: set the network server device profile to Class C too, or downlinks wait for the next uplink.

## FPorts

All multi-byte values are big-endian (MSB first). The device information and the periodic data carry local time (UTC + 5:30), every other uplink carries UTC.

The analog inputs A1-A4 are `channel_a` ... `channel_d` in the periodic data: `"disabled"`, `_current` (mA, 3 decimals), `_voltage` (V, 3 decimals) or, in digital mode, `_level` (`"HIGH"` above 1.8 V, else `"LOW"`).

|   FPORT    | DIRECTION | MESSAGE                                                                                                         |
| :--------: | :-------: | --------------------------------------------------------------------------------------------------------------- |
|     2      |  uplink   | device information (starts with `0004`, 18 bytes, once after every join), periodic data (starts with `0104`) |
|     4      |  uplink   | relay event: a schedule switched a relay (46 bytes)                                                             |
|   5 - 15   |   both    | commands; each is answered on its own FPort (starts with `0202`), unconfirmed (none for FPort 7), as MS-L5-CT-X1 |
| 17, 18, 19 |   both    | ADR, message type, ADR + SF + message type; answered on the same FPort                                          |

| FPORT | COMMAND               | JSON for the encoder |
| :---: | --------------------- | -------------------- |
|   5   | relays 1 and 2        | `{ "fPort": 5, "relay1": 1, "relay2": 0 }` |
|   5   | relays 1 - 8          | `{ "fPort": 5, "relay1": 1, "relay2": 0, "relay5": 1 }` |
|   6   | uplink interval       | `{ "fPort": 6, "txTime": 300 }` |
|   7   | relays, no answer     | `{ "fPort": 7, "relay1": 1, "relay2": 1 }` |
|   8   | Modbus coil write     | `{ "fPort": 8, "slaveId": 1, "numberofreg": 1, "address": 5, "value": 65280 }` |
|   9   | Modbus register write | `{ "fPort": 9, "slaveId": 1, "numberofreg": 1, "address": 16, "value": 1234 }` |
|  10   | store a Modbus field  | `{ "fPort": 10, "Field": 1, "slaveId": 1, "functionCode": 3, "Enable": 1, "dataType": 4, "numberOfParameters": 1, "Registeraddress": 101 }` |
|  11   | relay schedule        | `{ "fPort": 11, "index": 0, "startTime": 21600, "stopTime": 64800, "dayData": 127, "relayStatus": 0, "alarmType": 1, "enable": 1 }` |
|  12   | RS485 baud / parity   | `{ "fPort": 12, "baud": 9600, "parity": 0 }` |
|  13   | read registers now    | `{ "fPort": 13, "slaveId": 1, "functionCode": 3, "dataType": 4, "numberOfParameters": 1, "Registeraddress": 101 }` |
|  14   | read a schedule       | `{ "fPort": 14, "index": 0 }` |
|  15   | read a Modbus field   | `{ "fPort": 15, "index": 1 }` |
|  17   | ADR                   | `{ "fPort": 17, "adr": 1 }` |
|  18   | message type          | `{ "fPort": 18, "msgtype": 0 }` |
|  19   | ADR + SF + type       | `{ "fPort": 19, "adr": 0, "sf": 10, "msgtype": 0 }` |

The `"fPort"` key must be inside the JSON: ChirpStack v4 does not always pass the FPort to the encoder. Use the same FPort for the downlink itself. Every value is a number. The JSON of the MS-L5-CT-X1 board gives the same bytes on this board. The encoder checks every key and value first: a key it does not know or the command does not use, a missing key and a wrong value are refused with the reason, and nothing is sent.

Ports 5 and 7 take `"relay1"` ... `"relay8"`: 0 OFF, 1 ON. `"relay1"` and `"relay2"` together go out as one byte, as on MS-L5-CT-X1, and set both; with any of `"relay3"` ... `"relay8"` a relay not given stays as it is. In Three phase relay 1, 3, 5 and 7 are the START relays: 1 = START, 0 = STOP; a value for relay 2, 4, 6 or 8 is not used, as on MS-L5-CT-X1.

`"relayStatus"` is 0 relay 1, 1 relay 2, 2 both (as on MS-L5-CT-X1), or 3 - 255 as a bit mask of relays 1 - 8 (relay 3 = 4, relay 4 = 8, relay 5 = 16, relay 6 = 32, relay 7 = 64, relay 8 = 128, added up). `"dayData"` is Sunday 1, Monday 2, Tuesday 4, Wednesday 8, Thursday 16, Friday 32, Saturday 64, added up (127 = every day, 0 = never). Times are seconds after local midnight; `"startTime"` and `"stopTime"` cannot be the same (all day: 0 and 86400). Cyclic schedules (`"alarmType": 2`) add `"onTime"` and `"offTime"` (seconds); trigger schedules (`"alarmType": 3`) add `"threshold"`, `"condition"` (0 above, 1 below, 2 between, then `"min"` and `"max"`) and `"rs485Field"` (field 1 - 20, or 101 - 104 for analog channel 1 - 4). Always send the complete schedule, also to switch it off (`"enable": 0`).

Ports 10 and 13: `"Registeraddress"` is 1-based (the board asks register - 1), `"dataType"` 0 int16, 1 uint16, 2 int32, 3 int32 CDAB, 4 float, 5 float CDAB, 6 uint32 CDAB, 7 uint32. Port 12: `"parity"` 0 none, 1 odd, 2 even. Port 8: one coil is written with `"value"` 65280 (ON) or 0 (OFF).

The full command list, with the bytes, the range of each value and examples, is in the device document *Downlinks_LX2*.
