// GRIB2-Leser für die ICON-CH-Felder: Gitter 3.101, Simple Packing 16 Bit (docs/DATEN.md §4).
const signed16 = (b, o) => {
  const v = b.readUInt16BE(o);
  return v & 0x8000 ? -(v & 0x7fff) : v;
};

// [Typ, Wert]; Wert null = nicht gesetzt
const surface = (b, o) => [b[o], b[o] === 255 ? null : b.readUInt32BE(o + 2) / 10 ** (b[o + 1] & 0x80 ? -(b[o + 1] & 0x7f) : b[o + 1])];

function* messages(b) {
  let o = 0;
  while (o < b.length) {
    if (b.toString('latin1', o, o + 4) !== 'GRIB' || b[o + 7] !== 2) throw new Error('kein GRIB2');
    const end = o + Number(b.readBigUInt64BE(o + 8));
    if (end > b.length || end <= o) throw new Error('GRIB abgeschnitten');
    const m = { discipline: b[o + 6] };
    for (let p = o + 16; p < end - 4;) {
      const len = b.readUInt32BE(p);
      if (len < 5) throw new Error('GRIB-Sektion ungültig');
      switch (b[p + 4]) {
        case 1:
          m.ref = Date.UTC(b.readUInt16BE(p + 12), b[p + 14] - 1, b[p + 15], b[p + 16], b[p + 17], b[p + 18]);
          break;
        case 3:
          m.cells = b.readUInt32BE(p + 6);
          m.gridTemplate = b.readUInt16BE(p + 12);
          m.uuid = b.toString('hex', p + 19, p + 35);
          break;
        case 4:
          m.product = b.readUInt16BE(p + 7);
          m.category = b[p + 9];
          m.number = b[p + 10];
          m.timeUnit = b[p + 17];
          m.forecastTime = b.readUInt32BE(p + 18);
          m.surfaces = [surface(b, p + 22), surface(b, p + 28)];
          m.member = b[p + 35];
          break;
        case 5:
          m.count = b.readUInt32BE(p + 5);
          m.packing = b.readUInt16BE(p + 9);
          m.R = b.readFloatBE(p + 11);
          m.E = signed16(b, p + 15);
          m.D = signed16(b, p + 17);
          m.bits = b[p + 19];
          break;
        case 6: m.bitmap = b[p + 5]; break;
        case 7: m.data = b.subarray(p + 5, p + len); break;
      }
      p += len;
    }
    yield m;
    o = end;
  }
}

function values(m) {
  if (m.gridTemplate !== 101 || m.packing !== 0 || m.bitmap !== 255 || m.count !== m.cells) throw new Error('GRIB-Aufbau unerwartet');
  const out = new Float32Array(m.count), f2 = 2 ** m.E, f10 = 10 ** -m.D;
  if (m.bits === 0) return out.fill(m.R * f10); // konstantes Feld
  if (m.bits !== 16 || m.data.length < 2 * m.count) throw new Error('Packung unerwartet');
  for (let i = 0; i < m.count; i++) out[i] = (m.R + m.data.readUInt16BE(2 * i) * f2) * f10;
  return out;
}

const leadMinutes = m => (m.timeUnit === 0 ? m.forecastTime : m.timeUnit === 1 ? m.forecastTime * 60 : NaN);

module.exports = { messages, values, leadMinutes };
