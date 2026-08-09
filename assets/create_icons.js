const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// CRC32 implementation for PNG chunks
function makeCrcTable() {
  const cTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      if (c & 1) {
        c = 0xedb88320 ^ (c >>> 1);
      } else {
        c = c >>> 1;
      }
    }
    cTable[n] = c;
  }
  return cTable;
}

const crcTable = makeCrcTable();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createChunk(type, data) {
  const len = data.length;
  const buf = Buffer.alloc(8 + len + 4);
  buf.writeUInt32BE(len, 0);
  buf.write(type, 4, 4, 'ascii');
  data.copy(buf, 8);
  const typeAndData = buf.subarray(4, 8 + len);
  const crc = crc32(typeAndData);
  buf.writeUInt32BE(crc, 8 + len);
  return buf;
}

function generatePNG(width, height) {
  // Signature
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // color type 6: RGBA
  ihdrData[10] = 0; // compression
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace
  const ihdrChunk = createChunk('IHDR', ihdrData);

  // Scanlines with drawing
  const rawScanlines = Buffer.alloc(height * (1 + width * 4));

  const cx = width / 2;
  const cy = height / 2;
  const radius = width * 0.45;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * (1 + width * 4);
    rawScanlines[rowOffset] = 0; // Filter: None

    for (let x = 0; x < width; x++) {
      const pxOffset = rowOffset + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.sqrt(dx * dx + dy * dy);

      if (dist <= radius) {
        // Gradient background from indigo (#6366f1) to violet (#8b5cf6)
        const t = (x + y) / (width + height);
        const r = Math.round(99 + t * (139 - 99));
        const g = Math.round(102 + t * (92 - 102));
        const b = Math.round(241 + t * (246 - 241));

        // Draw a simple speaker / sound wave emblem in white in the middle
        const nx = (x - cx) / radius; // -1 to 1
        const ny = (y - cy) / radius; // -1 to 1

        let isIconPixel = false;
        // Speaker cone shape
        if (nx >= -0.5 && nx <= -0.2 && Math.abs(ny) <= 0.25) {
          isIconPixel = true; // speaker body
        } else if (nx > -0.2 && nx <= 0.1 && Math.abs(ny) <= (nx + 0.2) * 0.9 + 0.1) {
          isIconPixel = true; // speaker horn
        } else if (nx > 0.15 && nx <= 0.4) {
          // Sound waves
          const waveDist1 = Math.abs(Math.sqrt((nx - 0.0) * (nx - 0.0) + ny * ny) - 0.3);
          const waveDist2 = Math.abs(Math.sqrt((nx - 0.0) * (nx - 0.0) + ny * ny) - 0.5);
          if ((waveDist1 < 0.07 || waveDist2 < 0.07) && Math.abs(ny) < 0.5) {
            isIconPixel = true;
          }
        }

        if (isIconPixel) {
          rawScanlines[pxOffset] = 255;     // R
          rawScanlines[pxOffset + 1] = 255; // G
          rawScanlines[pxOffset + 2] = 255; // B
          rawScanlines[pxOffset + 3] = 255; // A
        } else {
          rawScanlines[pxOffset] = r;       // R
          rawScanlines[pxOffset + 1] = g;   // G
          rawScanlines[pxOffset + 2] = b;   // B
          rawScanlines[pxOffset + 3] = 255; // A
        }
      } else {
        // Transparent
        rawScanlines[pxOffset] = 0;
        rawScanlines[pxOffset + 1] = 0;
        rawScanlines[pxOffset + 2] = 0;
        rawScanlines[pxOffset + 3] = 0;
      }
    }
  }

  const idatCompressed = zlib.deflateSync(rawScanlines);
  const idatChunk = createChunk('IDAT', idatCompressed);

  // IEND
  const iendChunk = createChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([sig, ihdrChunk, idatChunk, iendChunk]);
}

const assetsDir = __dirname;

[16, 48, 128].forEach(size => {
  const pngBuf = generatePNG(size, size);
  const outPath = path.join(assetsDir, `icon${size}.png`);
  fs.writeFileSync(outPath, pngBuf);
  console.log(`Generated ${outPath} (${pngBuf.length} bytes)`);
});
