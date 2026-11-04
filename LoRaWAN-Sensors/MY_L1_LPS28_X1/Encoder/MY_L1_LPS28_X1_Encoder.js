// ===================================================================
// DOWNLINK ENCODER — JSON -> bytes. Enqueue with matching fPort + "port".
//   16 TXinterval, 17 ADR, 18 MsgType, 19 MSGINFO(adr+sf+msgtype),
//   20 TrigCfg(+enable), 21 SampCfg(+enable), 24 NewBattery(0x64)
//   MSGINFO takes "sf" 7..12, sent RAW on the wire. The firmware converts
//   SF<->DR (downlink path only); the codec does no rate math.
//   TrigCfg param 0 = pressure (hPa), 1 = level (cm), 2 = temperature (degC);
//   min/max in real units, sent x10 (pressure, level) or x100 (temperature).
//   SampCfg param: 0 pressure, 1 level, 2 both, 3 temperature.
// ===================================================================
function encodeDownlink(input) {
  var d = input.data;
  // ChirpStack may not pass input.fPort into encodeDownlink reliably,
  // so accept a "port" field in the JSON as the primary source.
  var fport = (d && d.port !== undefined) ? d.port :
              (d && d.fPort !== undefined) ? d.fPort : input.fPort;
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
        return { bytes: [], fPort: fport, errors: ["port 24: battery must be 100"] };
      }
      bytes = [0x64];
      break;

    default:
      return { bytes: [], fPort: fport, errors: ["unknown fPort " + fport] };
  }
  return { bytes: bytes, fPort: fport };
}

// ===================================================================
// DOWNLINK DECODER — lets ChirpStack show queued downlinks back as JSON
// (self-contained: no helpers, so the Encoder file can carry it alone)
// ===================================================================
function decodeDownlink(input) {
  var b = input.bytes, p = input.fPort, o = {};
  switch (p) {
    case 16: o.interval = ((b[0]<<24)|(b[1]<<16)|(b[2]<<8)|b[3]) >>> 0; break;
    case 17: o.adr = b[0]; break;
    case 18: o.msgtype = b[0]; break;
    case 19: o.adr=b[0]; o.sf=b[1]; o.msgtype=b[2]; break;    // wire carries SF
    case 20:
      o.trig=b[0]; o.param=b[1];
      var mn = (b[2]<<8)|b[3], mx = (b[4]<<8)|b[5];
      if (b[1] === 2) {                      // temperature: signed x100
        if (mn & 0x8000) mn -= 0x10000;
        if (mx & 0x8000) mx -= 0x10000;
        o.min = mn / 100; o.max = mx / 100;
      } else {                               // pressure / level: unsigned x10
        o.min = mn / 10; o.max = mx / 10;
      }
      o.checktime=(b[6]<<8)|b[7]; o.enable=b[8];
      break;
    case 21: o.param=b[0]; o.count=b[1]; o.enable=b[2]; break;
    case 24: o.battery = b[0]; break;                        // 0x64 = 100 %
  }
  return { data: o };
}
