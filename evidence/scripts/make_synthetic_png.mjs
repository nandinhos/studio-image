import fs from 'node:fs';
import zlib from 'node:zlib';
import crypto from 'node:crypto';

const width = 512;
const height = 512;
const raw = Buffer.alloc((width * 4 + 1) * height);

for (let y = 0; y < height; y++) {
  const rowStart = y * (width * 4 + 1);
  raw[rowStart] = 0; // filter type 0
  for (let x = 0; x < width; x++) {
    const px = rowStart + 1 + x * 4;
    const dx = x - 256;
    const dy = y - 256;
    const inCircle = dx * dx + dy * dy <= 110 * 110;
    if (inCircle) {
      raw[px] = 220;     // R
      raw[px + 1] = 38;  // G
      raw[px + 2] = 38;  // B
      raw[px + 3] = 255; // A
    } else {
      raw[px] = 244;
      raw[px + 1] = 244;
      raw[px + 2] = 246;
      raw[px + 3] = 255;
    }
  }
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  crcTable[n] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(width, 0);
ihdr.writeUInt32BE(height, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
const idat = zlib.deflateSync(raw);
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr),
  chunk('IDAT', idat),
  chunk('IEND', Buffer.alloc(0)),
]);

const outPath = process.argv[2] || '/home/gacpac/projects/studio-image/evidence/codex-runs/w04/input-synthetic.png';
fs.writeFileSync(outPath, png);
const hash = crypto.createHash('sha256').update(png).digest('hex');
console.log(JSON.stringify({ outPath, bytes: png.length, width, height, sha256: hash }));
