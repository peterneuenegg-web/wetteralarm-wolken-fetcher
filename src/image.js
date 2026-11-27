// Graustufen-WebP: Pixelwert = Bewölkung in Prozent (0–100).
const sharp = require('sharp');

const clamp = x => Math.min(100, Math.max(0, x));
const raw = (px, width, height) => sharp(px, { raw: { width, height, channels: 1 } });

// Exakte Werte fürs Antippen, auf step Prozent gerundet
function encodeValues(vals, width, height, step) {
  const px = Uint8Array.from(vals, x => clamp(Math.round(x / step) * step));
  return raw(px, width, height).webp({ lossless: true, effort: 4 }).toBuffer();
}

// Anzeige: verlustbehaftet, einzelne Pixel weichen ab
function encodeDisplay(vals, width, height, quality) {
  const px = Uint8Array.from(vals, x => clamp(Math.round(x)));
  return raw(px, width, height).webp({ quality, effort: 4 }).toBuffer();
}

module.exports = { encodeValues, encodeDisplay };
