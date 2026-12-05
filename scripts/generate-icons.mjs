import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = resolve(__dirname, '..');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);

  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);

  return Buffer.concat([len, typeBytes, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // Filter type 0 (None)
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const idat = deflateSync(raw, { level: 9 });

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp01(value) {
  return Math.max(0, Math.min(1, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function roundedRectSdf(px, py, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(px - cx) - (halfW - radius);
  const dy = Math.abs(py - cy) - (halfH - radius);
  const outDist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
  const inDist = Math.min(Math.max(dx, dy), 0);
  return outDist + inDist - radius;
}

function segmentDistance(px, py, x1, y1, x2, y2) {
  const vx = x2 - x1;
  const vy = y2 - y1;
  const lenSq = vx * vx + vy * vy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = clamp01(((px - x1) * vx + (py - y1) * vy) / lenSq);
  return Math.hypot(px - (x1 + t * vx), py - (y1 + t * vy));
}

function blendPixel(buf, idx, r, g, b, alpha) {
  if (alpha <= 0) return;
  const a = clamp01(alpha);
  const inv = 1 - a;
  const existingA = buf[idx + 3] / 255;
  const outA = a + existingA * inv;
  if (outA <= 0) return;

  buf[idx] = Math.round((r * a + buf[idx] * existingA * inv) / outA);
  buf[idx + 1] = Math.round((g * a + buf[idx + 1] * existingA * inv) / outA);
  buf[idx + 2] = Math.round((b * a + buf[idx + 2] * existingA * inv) / outA);
  buf[idx + 3] = Math.round(outA * 255);
}

/**
 * Renders the Today Jr! icon at a target square pixel size:
 * YouTube charcoal badge (#181818 -> #0F0F0F) with official YouTube Red (#FF0033) signal accent.
 * Uses optical sizing: bold double-chevrons with no outer rim at 16px, subtle beveled rim at 48/128px.
 */
function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const isTiny = size <= 20;
  const margin = isTiny ? 0.5 : Math.max(1, size * 0.055);
  const halfExtent = size / 2 - margin;
  const cornerRadius = size * 0.25;
  const borderWidth = isTiny ? 0 : Math.max(1.2, size * 0.052);
  const aaWidth = isTiny ? 0.75 : 0.85;

  // Optical chevron sizing: slightly bolder and wider at 16x16 so toolbar silhouette reads cleanly.
  const strokeHalf = isTiny ? size * 0.088 : size * 0.068;
  const leftX = isTiny ? size * 0.21 : size * 0.255;
  const leftTipX = isTiny ? size * 0.43 : size * 0.455;
  const rightX = isTiny ? size * 0.49 : size * 0.505;
  const rightTipX = isTiny ? size * 0.72 : size * 0.705;
  const topY = isTiny ? size * 0.26 : size * 0.29;
  const botY = isTiny ? size * 0.74 : size * 0.71;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const idx = (y * size + x) * 4;

      const sdf = roundedRectSdf(px, py, cx, cy, halfExtent, halfExtent, cornerRadius);
      const badgeCoverage = clamp01(0.5 - sdf / aaWidth);
      if (badgeCoverage <= 0) continue;

      // YouTube charcoal surface (#181818 top -> #0F0F0F bottom)
      const vGrad = py / size;
      const bgR = Math.round(lerp(24, 15, vGrad));
      const bgG = Math.round(lerp(24, 15, vGrad));
      const bgB = Math.round(lerp(24, 15, vGrad));
      blendPixel(rgba, idx, bgR, bgG, bgB, badgeCoverage);

      // Official YouTube Red (#FF0033) rim on 48px and 128px, fading smoothly toward bottom-right
      if (borderWidth > 0) {
        const diag = clamp01((px * 0.55 + py * 0.45) / size);
        const rimR = Math.round(lerp(255, 56, diag));
        const rimG = Math.round(lerp(0, 56, diag));
        const rimB = Math.round(lerp(51, 56, diag));
        const borderMask = clamp01((sdf + borderWidth) / aaWidth) * badgeCoverage;
        if (borderMask > 0) {
          blendPixel(rgba, idx, rimR, rimG, rimB, borderMask * 0.9);
        }
      }

      // First chevron (`>`) in crisp off-white (#F1F1F1), second (`>`) in YouTube Red (#FF0033)
      const d1 = Math.min(
        segmentDistance(px, py, leftX, topY, leftTipX, cy),
        segmentDistance(px, py, leftTipX, cy, leftX, botY),
      );
      const cov1 = clamp01((strokeHalf - d1) / aaWidth + 0.5);
      if (cov1 > 0) {
        blendPixel(rgba, idx, 241, 241, 241, cov1);
      }

      const d2 = Math.min(
        segmentDistance(px, py, rightX, topY, rightTipX, cy),
        segmentDistance(px, py, rightTipX, cy, rightX, botY),
      );
      const cov2 = clamp01((strokeHalf - d2) / aaWidth + 0.5);
      if (cov2 > 0) {
        blendPixel(rgba, idx, 255, 0, 51, cov2);
      }
    }
  }

  return encodePngRgba(size, size, rgba);
}

export function generateAllIcons(targetDir = resolve(PROJECT_ROOT, 'public/icons')) {
  mkdirSync(targetDir, { recursive: true });
  const sizes = [16, 48, 128];
  const created = [];
  for (const size of sizes) {
    const outPath = resolve(targetDir, `icon-${size}.png`);
    const png = renderIcon(size);
    writeFileSync(outPath, png);
    created.push({ size, path: outPath });
  }
  return created;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const files = generateAllIcons();
  for (const f of files) {
    console.log(`Generated ${f.size}x${f.size} icon -> ${f.path}`);
  }
}
