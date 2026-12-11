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

function arcDistance(px, py, cx, cy, radius, startRad, endRad) {
  const dx = px - cx;
  const dy = py - cy;
  let angle = Math.atan2(dy, dx);
  while (angle < startRad) angle += Math.PI * 2;
  if (angle <= endRad) {
    return Math.abs(Math.hypot(dx, dy) - radius);
  }
  const ax = cx + radius * Math.cos(startRad);
  const ay = cy + radius * Math.sin(startRad);
  const bx = cx + radius * Math.cos(endRad);
  const by = cy + radius * Math.sin(endRad);
  return Math.min(Math.hypot(px - ax, py - ay), Math.hypot(px - bx, py - by));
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
 * Dark charcoal badge with a subtle crimson-to-slate rim, an unfilled metallic speedometer dial
 * with major/minor radial ticks, and a single crimson forward chevron (`>`).
 */
function renderIcon(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const cx = size / 2;
  const cy = size / 2;
  const isTiny = size <= 20;
  // Tight outer margin so toolbar icons (16px / 48px) match the footprint of Bitwarden/Vimium
  const margin = isTiny ? 0 : size <= 48 ? Math.max(0.5, size * 0.015) : size * 0.035;
  const halfExtent = size / 2 - margin;
  const cornerRadius = size * 0.24;
  const borderWidth = isTiny ? 0 : Math.max(1.0, size * 0.042);
  const aaWidth = isTiny ? 0.75 : 0.85;

  // Optical center for the open-bottom speedometer dial (shifted slightly down for vertical balance)
  const dialCy = size * 0.54;
  const dialR = isTiny ? size * 0.37 : size <= 48 ? size * 0.365 : size * 0.355;
  const dialStrokeHalf = isTiny ? size * 0.032 : size * 0.017;
  const dialStart = (135 * Math.PI) / 180;
  const dialEnd = (405 * Math.PI) / 180;

  // Tick geometry
  const majorTickInner = dialR - size * 0.075;
  const majorTickOuter = dialR - size * 0.032;
  const minorTickInner = dialR - size * 0.056;
  const minorTickOuter = dialR - size * 0.032;
  const majorTickHalf = isTiny ? size * 0.022 : size * 0.013;
  const minorTickHalf = size * 0.008;

  const majorAngles = isTiny ? [135, 202.5, 270, 337.5, 405] : [135, 180, 225, 270, 315, 360, 405];
  const minorAngles = isTiny ? [] : [157.5, 202.5, 247.5, 292.5, 337.5, 382.5];

  // Single crimson chevron (`>`) centered inside the dial
  const chevStrokeHalf = isTiny ? size * 0.084 : size * 0.056;
  const chevLeftX = isTiny ? size * 0.4 : size * 0.425;
  const chevTipX = isTiny ? size * 0.64 : size * 0.61;
  const chevTopY = dialCy - (isTiny ? size * 0.16 : size * 0.14);
  const chevBotY = dialCy + (isTiny ? size * 0.16 : size * 0.14);

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const idx = (y * size + x) * 4;

      const sdf = roundedRectSdf(px, py, cx, cy, halfExtent, halfExtent, cornerRadius);
      const badgeCoverage = clamp01(0.5 - sdf / aaWidth);
      if (badgeCoverage <= 0) continue;

      // Subtle radial depth inside charcoal badge (#1f1f25 center -> #0d0d10 edge)
      const radial = clamp01(Math.hypot(px - cx, py - cy) / (size * 0.58));
      const bgR = Math.round(lerp(30, 12, radial));
      const bgG = Math.round(lerp(30, 12, radial));
      const bgB = Math.round(lerp(36, 15, radial));
      blendPixel(rgba, idx, bgR, bgG, bgB, badgeCoverage);

      // Subtle crimson-to-slate rim on 48px and 128px
      if (borderWidth > 0) {
        const diag = clamp01((px * 0.55 + py * 0.45) / size);
        const rimR = Math.round(lerp(220, 56, diag));
        const rimG = Math.round(lerp(20, 56, diag));
        const rimB = Math.round(lerp(60, 64, diag));
        const borderMask = clamp01((sdf + borderWidth) / aaWidth) * badgeCoverage;
        if (borderMask > 0) {
          blendPixel(rgba, idx, rimR, rimG, rimB, borderMask * 0.78);
        }
      }

      // Unfilled metallic speedometer dial arc
      const dArc = arcDistance(px, py, cx, dialCy, dialR, dialStart, dialEnd);
      const covArc = clamp01((dialStrokeHalf - dArc) / aaWidth + 0.5);
      if (covArc > 0) {
        const arcShade = clamp01(1 - (py / size) * 0.5);
        const ar = Math.round(lerp(72, 125, arcShade));
        const ag = Math.round(lerp(74, 128, arcShade));
        const ab = Math.round(lerp(86, 142, arcShade));
        blendPixel(rgba, idx, ar, ag, ab, covArc);
      }

      // Major ticks (12 o'clock sweet-spot tick highlighted in bright white)
      for (const deg of majorAngles) {
        const rad = (deg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const dTick = segmentDistance(
          px,
          py,
          cx + majorTickInner * cos,
          dialCy + majorTickInner * sin,
          cx + majorTickOuter * cos,
          dialCy + majorTickOuter * sin,
        );
        const covTick = clamp01((majorTickHalf - dTick) / aaWidth + 0.5);
        if (covTick > 0) {
          if (deg === 270) {
            blendPixel(rgba, idx, 245, 245, 250, covTick);
          } else {
            blendPixel(rgba, idx, 165, 168, 180, covTick * 0.9);
          }
        }
      }

      // Minor ticks (48px and 128px)
      for (const deg of minorAngles) {
        const rad = (deg * Math.PI) / 180;
        const cos = Math.cos(rad);
        const sin = Math.sin(rad);
        const dMinor = segmentDistance(
          px,
          py,
          cx + minorTickInner * cos,
          dialCy + minorTickInner * sin,
          cx + minorTickOuter * cos,
          dialCy + minorTickOuter * sin,
        );
        const covMinor = clamp01((minorTickHalf - dMinor) / aaWidth + 0.5);
        if (covMinor > 0) {
          blendPixel(rgba, idx, 105, 108, 120, covMinor * 0.85);
        }
      }

      // Single minimalistic crimson chevron (`>`) with vertical jewel gradient
      const dChev = Math.min(
        segmentDistance(px, py, chevLeftX, chevTopY, chevTipX, dialCy),
        segmentDistance(px, py, chevTipX, dialCy, chevLeftX, chevBotY),
      );
      const covChev = clamp01((chevStrokeHalf - dChev) / aaWidth + 0.5);
      if (covChev > 0) {
        const chevGrad = clamp01((py - chevTopY) / (chevBotY - chevTopY));
        const cr = Math.round(lerp(255, 224, chevGrad));
        const cg = Math.round(lerp(42, 0, chevGrad));
        const cb = Math.round(lerp(85, 48, chevGrad));
        blendPixel(rgba, idx, cr, cg, cb, covChev);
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
