/* 纯 JS PNG 裁剪（无外部依赖）：node tools/crop-png.js IN.png OUT.png x y w h
   支持 truecolor(2)/truecolor-alpha(6)，bit depth 8，非隔行。 */
const fs = require('fs'), zlib = require('zlib');
const [input, output, sxS, syS, wS, hS] = process.argv.slice(2);
if (!input || !output || !sxS || !syS || !wS || !hS) {
  console.error('用法: node tools/crop-png.js IN.png OUT.png x y w h'); process.exit(1);
}
const sx = +sxS, sy = +syS, cw = +wS, ch = +hS;
const buf = fs.readFileSync(input);
let off = 8, ihdr = null; const idat = [];
while (off < buf.length) {
  const len = buf.readUInt32BE(off), type = buf.toString('ascii', off + 4, off + 8);
  const data = buf.slice(off + 8, off + 8 + len);
  if (type === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], color: data[9], interlace: data[12] };
  if (type === 'IDAT') idat.push(data);
  off += 12 + len;
  if (type === 'IEND') break;
}
if (!ihdr || ihdr.depth !== 8 || ihdr.interlace !== 0 || ![2, 6].includes(ihdr.color)) {
  console.error('不支持的 PNG 格式', ihdr); process.exit(1);
}
const bpp = ihdr.color === 6 ? 4 : 3;
const stride = ihdr.w * bpp;
const raw = zlib.inflateSync(Buffer.concat(idat));
const pixels = Buffer.alloc(stride * ihdr.h);
let pos = 0;
for (let y = 0; y < ihdr.h; y++) {
  const ft = raw[pos++];
  const line = raw.slice(pos, pos + stride); pos += stride;
  const cur = pixels.slice(y * stride, (y + 1) * stride);
  const prev = y > 0 ? pixels.slice((y - 1) * stride, y * stride) : Buffer.alloc(stride);
  for (let i = 0; i < stride; i++) {
    const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
    let v = line[i];
    if (ft === 1) v += a;
    else if (ft === 2) v += b;
    else if (ft === 3) v += (a + b) >> 1;
    else if (ft === 4) {
      const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
      v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
    }
    cur[i] = v & 0xff;
  }
}
const out = Buffer.alloc(cw * ch * bpp);
for (let y = 0; y < ch; y++) {
  pixels.copy(out, y * cw * bpp, (sy + y) * stride + sx * bpp, (sy + y) * stride + (sx + cw) * bpp);
}
// 重新编码 PNG，filter 0（无滤波）
const rows = Buffer.alloc(ch * (1 + cw * bpp));
for (let y = 0; y < ch; y++) {
  rows[y * (1 + cw * bpp)] = 0;
  out.copy(rows, y * (1 + cw * bpp) + 1, y * cw * bpp, (y + 1) * cw * bpp);
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}
let crcTable = null;
function crc32(b) {
  if (!crcTable) { crcTable = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c; } }
  let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8); return c ^ 0xffffffff;
}
const newIhdr = Buffer.alloc(13);
newIhdr.writeUInt32BE(cw, 0); newIhdr.writeUInt32BE(ch, 4);
newIhdr[8] = 8; newIhdr[9] = ihdr.color; newIhdr[10] = 0; newIhdr[11] = 0; newIhdr[12] = 0;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', newIhdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))
]);
fs.writeFileSync(output, png);
console.log(`裁剪完成 ${output} ${cw}x${ch} ${(png.length / 1024).toFixed(0)}KB (原 ${ihdr.w}x${ihdr.h})`);
