/* 纯 JS PNG 缩小（无依赖）：node tools/resize-png.js IN.png OUT.png TARGET
   最近邻采样，适合噪点纹理；保持 RGB(A) 8bit。 */
const fs = require('fs'), zlib = require('zlib');
const [input, output, targetS] = process.argv.slice(2);
if (!input || !output || !targetS) { console.error('用法: node tools/resize-png.js IN.png OUT.png 256'); process.exit(1); }
const target = +targetS;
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
if (!ihdr || ihdr.depth !== 8 || ihdr.interlace !== 0 || ![2, 6].includes(ihdr.color)) { console.error('不支持', ihdr); process.exit(1); }
const bpp = ihdr.color === 6 ? 4 : 3, stride = ihdr.w * bpp;
const raw = zlib.inflateSync(Buffer.concat(idat));
const px = Buffer.alloc(stride * ihdr.h);
let pos = 0;
for (let y = 0; y < ihdr.h; y++) {
  const ft = raw[pos++], line = raw.slice(pos, pos + stride); pos += stride;
  const cur = px.slice(y * stride, (y + 1) * stride), prev = y > 0 ? px.slice((y - 1) * stride, y * stride) : Buffer.alloc(stride);
  for (let i = 0; i < stride; i++) {
    const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
    let v = line[i];
    if (ft === 1) v += a; else if (ft === 2) v += b; else if (ft === 3) v += (a + b) >> 1;
    else if (ft === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c); }
    cur[i] = v & 0xff;
  }
}
const nw = target, nh = Math.round(ihdr.h * target / ihdr.w);
const out = Buffer.alloc(nw * nh * bpp);
for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
  const sy = Math.floor(y * ihdr.h / nh), sx = Math.floor(x * ihdr.w / nw);
  px.copy(out, (y * nw + x) * bpp, sy * stride + sx * bpp, sy * stride + sx * bpp + bpp);
}
const rows = Buffer.alloc(nh * (1 + nw * bpp));
for (let y = 0; y < nh; y++) { rows[y * (1 + nw * bpp)] = 0; out.copy(rows, y * (1 + nw * bpp) + 1, y * nw * bpp, (y + 1) * nw * bpp); }
let crcTable = null;
function crc32(b) {
  if (!crcTable) { crcTable = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c; } }
  let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8); return c ^ 0xffffffff;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
  return Buffer.concat([len, td, crc]);
}
const hdr = Buffer.alloc(13); hdr.writeUInt32BE(nw, 0); hdr.writeUInt32BE(nh, 4);
hdr[8] = 8; hdr[9] = ihdr.color;
const png = Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', hdr), chunk('IDAT', zlib.deflateSync(rows, {level:9})), chunk('IEND', Buffer.alloc(0))]);
fs.writeFileSync(output, png);
console.log(`${output} ${nw}x${nh} ${(png.length/1024).toFixed(0)}KB (原 ${(buf.length/1024).toFixed(0)}KB)`);
