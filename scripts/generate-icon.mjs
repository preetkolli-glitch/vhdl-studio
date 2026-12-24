import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const outDir = path.resolve('build');
fs.mkdirSync(outDir, { recursive: true });

/**
 * Render an anti-aliased 256x256 RGBA NOT-gate icon (classic triangle + inversion bubble + input/output wires)
 */
function renderNotGateRgba(size) {
  const buf = Buffer.alloc(size * size * 4);

  function setPixel(x, y, r, g, b, a) {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const idx = (y * size + x) * 4;
    const alpha = a / 255;
    const inv = 1 - alpha;
    buf[idx] = Math.round(r * alpha + buf[idx] * inv);
    buf[idx + 1] = Math.round(g * alpha + buf[idx + 1] * inv);
    buf[idx + 2] = Math.round(b * alpha + buf[idx + 2] * inv);
    buf[idx + 3] = Math.min(255, Math.round(a + buf[idx + 3] * inv));
  }

  function sdRoundedRect(px, py, cx, cy, hw, hh, r) {
    const dx = Math.abs(px - cx) - hw + r;
    const dy = Math.abs(py - cy) - hh + r;
    return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
  }

  function sdSegment(px, py, ax, ay, bx, by) {
    const pax = px - ax;
    const pay = py - ay;
    const bax = bx - ax;
    const bay = by - ay;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
    return Math.hypot(pax - bax * h, pay - bay * h);
  }

  function sdTriangle(px, py, p0x, p0y, p1x, p1y, p2x, p2y) {
    const e0x = p1x - p0x, e0y = p1y - p0y;
    const e1x = p2x - p1x, e1y = p2y - p1y;
    const e2x = p0x - p2x, e2y = p0y - p2y;
    const v0x = px - p0x, v0y = py - p0y;
    const v1x = px - p1x, v1y = py - p1y;
    const v2x = px - p2x, v2y = py - p2y;
    const pq0x = v0x - e0x * Math.max(0, Math.min(1, (v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y)));
    const pq0y = v0y - e0y * Math.max(0, Math.min(1, (v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y)));
    const pq1x = v1x - e1x * Math.max(0, Math.min(1, (v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y)));
    const pq1y = v1y - e1y * Math.max(0, Math.min(1, (v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y)));
    const pq2x = v2x - e2x * Math.max(0, Math.min(1, (v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y)));
    const pq2y = v2y - e2y * Math.max(0, Math.min(1, (v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y)));
    const s = Math.sign(e0x * e2y - e0y * e2x);
    const d0x = pq0x * pq0x + pq0y * pq0y;
    const d0y = s * (v0x * e0y - v0y * e0x);
    const d1x = pq1x * pq1x + pq1y * pq1y;
    const d1y = s * (v1x * e1y - v1y * e1x);
    const d2x = pq2x * pq2x + pq2y * pq2y;
    const d2y = s * (v2x * e2y - v2y * e2x);
    const minX = Math.min(d0x, d1x, d2x);
    const minY = Math.min(d0y, d1y, d2y);
    return -Math.sqrt(minX) * Math.sign(minY);
  }

  const s = size / 256;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (x + 0.5) / s;
      const py = (y + 0.5) / s;

      // 1. Machined anodized carbon tile (#171614 with #3d3932 bezel)
      const bgDist = sdRoundedRect(px, py, 128, 128, 114, 114, 28);
      if (bgDist <= 1) {
        const aa = Math.max(0, Math.min(1, 1 - bgDist));
        const isBorder = bgDist > -5;
        const r = isBorder ? 66 : 23;
        const g = isBorder ? 62 : 22;
        const b = isBorder ? 54 : 20;
        setPixel(x, y, r, g, b, Math.round(aa * 255));
      }

      // 2. Corner registration ticks (instrument bezel detail)
      const tickSegs = [
        sdSegment(px, py, 34, 34, 52, 34), sdSegment(px, py, 34, 34, 34, 52),
        sdSegment(px, py, 222, 34, 204, 34), sdSegment(px, py, 222, 34, 222, 52),
        sdSegment(px, py, 34, 222, 52, 222), sdSegment(px, py, 34, 222, 34, 204),
        sdSegment(px, py, 222, 222, 204, 222), sdSegment(px, py, 222, 222, 222, 204),
      ];
      const dTick = Math.min(...tickSegs) - 2.6;
      if (dTick <= 1) {
        setPixel(x, y, 92, 86, 76, Math.round(Math.max(0, Math.min(1, 1 - dTick)) * 255));
      }

      // 3. Input wire (left) and Output wire (right)
      const strokeW = 7.5;
      const dInWire = sdSegment(px, py, 24, 128, 70, 128);
      const dOutWire = sdSegment(px, py, 198, 128, 218, 128);
      const dWire = Math.min(dInWire, dOutWire) - strokeW;
      if (dWire <= 1) {
        const aa = Math.max(0, Math.min(1, 1 - dWire));
        setPixel(x, y, 224, 219, 209, Math.round(aa * 255));
      }

      // 4. NOT Gate Triangle: (68, 62) -> (166, 128) -> (68, 194)
      const dTri = sdTriangle(px, py, 68, 62, 166, 128, 68, 194);
      if (dTri <= 1) {
        const fillAA = Math.max(0, Math.min(1, 1 - dTri));
        const isEdge = dTri > -11;
        if (isEdge) {
          setPixel(x, y, 240, 237, 230, Math.round(fillAA * 255));
        } else {
          setPixel(x, y, 36, 34, 30, Math.round(fillAA * 255));
        }
      }

      // 5. Inversion Bubble at tip: center (182, 128), outer radius 17
      const dBub = Math.hypot(px - 182, py - 128);
      const dBubOuter = dBub - 17;
      if (dBubOuter <= 1) {
        const aa = Math.max(0, Math.min(1, 1 - dBubOuter));
        if (dBub > 7.5) {
          setPixel(x, y, 240, 237, 230, Math.round(aa * 255));
        } else {
          setPixel(x, y, 23, 22, 20, Math.round(aa * 255));
        }
      }

      // 6. Signature Signal Orange live output jewel at (224, 128)
      const dJewel = Math.hypot(px - 224, py - 128) - 11;
      if (dJewel <= 1) {
        setPixel(x, y, 255, 85, 0, Math.round(Math.max(0, Math.min(1, 1 - dJewel)) * 255));
      }
    }
  }

  return buf;
}

function encodePng(rgba, width, height) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c ^= buf[i];
      for (let k = 0; k < 8; k++) {
        c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
      }
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function makeChunk(type, data) {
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
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw);

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(pngEntries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type = 1 (icon)
  header.writeUInt16LE(pngEntries.length, 4);

  const dir = Buffer.alloc(16 * pngEntries.length);
  let offset = 6 + dir.length;

  pngEntries.forEach((entry, i) => {
    const off = i * 16;
    dir[off] = entry.size >= 256 ? 0 : entry.size;
    dir[off + 1] = entry.size >= 256 ? 0 : entry.size;
    dir[off + 2] = 0;
    dir[off + 3] = 0;
    dir.writeUInt16LE(1, off + 4);
    dir.writeUInt16LE(32, off + 6);
    dir.writeUInt32LE(entry.png.length, off + 8);
    dir.writeUInt32LE(offset, off + 12);
    offset += entry.png.length;
  });

  return Buffer.concat([header, dir, ...pngEntries.map((e) => e.png)]);
}

const sizes = [256, 64, 48, 32, 16];
const entries = sizes.map((sz) => {
  const rgba = renderNotGateRgba(sz);
  return { size: sz, png: encodePng(rgba, sz, sz) };
});

fs.writeFileSync(path.join(outDir, 'icon.png'), entries[0].png);
fs.writeFileSync(path.join(outDir, 'icon.ico'), encodeIco(entries));
console.log('Generated build/icon.png and build/icon.ico successfully.');
