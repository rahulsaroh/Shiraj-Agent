/**
 * @license
 * Copyright 2026 AionUi (aionui.com)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Minimal 3x5 pixel font glyphs for rendering crisp coordinate labels
 * directly onto raw Electron NativeImage bitmap buffers with zero native deps.
 */
const DIGIT_GLYPHS: Record<string, string[]> = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
};

export type CoordinateGridOptions = {
  /** Pixel interval between major grid lines (default 100, clamped 40..400). */
  spacing?: number;
  /** Raw pixel buffer channel order (Electron NativeImage.toBitmap() uses 'bgra' on Windows/Linux). */
  channelOrder?: 'bgra' | 'rgba';
};

function blendPixel(
  buffer: Buffer,
  width: number,
  height: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  alpha: number,
  isBgra: boolean
): void {
  if (x < 0 || y < 0 || x >= width || y >= height) {
    return;
  }
  const offset = (y * width + x) * 4;
  const inv = 1 - alpha;
  if (isBgra) {
    buffer[offset] = Math.round(buffer[offset] * inv + b * alpha);
    buffer[offset + 1] = Math.round(buffer[offset + 1] * inv + g * alpha);
    buffer[offset + 2] = Math.round(buffer[offset + 2] * inv + r * alpha);
    buffer[offset + 3] = 255;
  } else {
    buffer[offset] = Math.round(buffer[offset] * inv + r * alpha);
    buffer[offset + 1] = Math.round(buffer[offset + 1] * inv + g * alpha);
    buffer[offset + 2] = Math.round(buffer[offset + 2] * inv + b * alpha);
    buffer[offset + 3] = 255;
  }
}

function drawLabel(
  buffer: Buffer,
  width: number,
  height: number,
  startX: number,
  startY: number,
  text: string,
  isBgra: boolean
): void {
  const scale = width >= 1600 || height >= 1000 ? 2 : 1;
  const charW = 3 * scale;
  const charGap = scale;
  const charH = 5 * scale;
  const pad = scale * 2;
  const boxW = text.length * charW + Math.max(0, text.length - 1) * charGap + pad * 2;
  const boxH = charH + pad * 2;

  // Draw dark translucent backdrop for readability over any desktop wallpaper
  for (let dy = 0; dy < boxH; dy++) {
    for (let dx = 0; dx < boxW; dx++) {
      blendPixel(buffer, width, height, startX + dx, startY + dy, 12, 16, 24, 0.78, isBgra);
    }
  }

  let cursorX = startX + pad;
  const textY = startY + pad;
  for (const ch of text) {
    const glyph = DIGIT_GLYPHS[ch];
    if (glyph) {
      for (let row = 0; row < glyph.length; row++) {
        for (let col = 0; col < glyph[row].length; col++) {
          if (glyph[row][col] === '1') {
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                blendPixel(
                  buffer,
                  width,
                  height,
                  cursorX + col * scale + sx,
                  textY + row * scale + sy,
                  110,
                  231,
                  255,
                  0.98,
                  isBgra
                );
              }
            }
          }
        }
      }
    }
    cursorX += charW + charGap;
  }
}

/**
 * Overlay a semi-transparent coordinate grid with pixel axis labels onto a raw bitmap buffer.
 * Returns a new Buffer leaving the input unchanged.
 */
export function overlayCoordinateGrid(
  source: Buffer,
  width: number,
  height: number,
  options: CoordinateGridOptions = {}
): { buffer: Buffer; spacing: number } {
  const spacing = Math.max(40, Math.min(400, Math.round(options.spacing ?? 100)));
  const isBgra = (options.channelOrder ?? 'bgra') === 'bgra';
  const expectedLength = width * height * 4;
  if (width <= 0 || height <= 0 || source.length < expectedLength) {
    throw new Error('Invalid bitmap buffer dimensions for coordinate grid overlay.');
  }

  const out = Buffer.from(source);

  // Vertical lines
  for (let x = 0; x < width; x += spacing) {
    const isMajor = x % (spacing * 2) === 0;
    const alpha = isMajor ? 0.42 : 0.24;
    for (let y = 0; y < height; y++) {
      blendPixel(out, width, height, x, y, 0, 212, 255, alpha, isBgra);
    }
    if (x > 0) {
      drawLabel(out, width, height, x + 2, 2, String(x), isBgra);
    }
  }

  // Horizontal lines
  for (let y = 0; y < height; y += spacing) {
    const isMajor = y % (spacing * 2) === 0;
    const alpha = isMajor ? 0.42 : 0.24;
    for (let x = 0; x < width; x++) {
      blendPixel(out, width, height, x, y, 0, 212, 255, alpha, isBgra);
    }
    if (y > 0) {
      drawLabel(out, width, height, 2, y + 2, String(y), isBgra);
    }
  }

  // Subtle intersection crosshairs for easier visual alignment
  for (let y = spacing; y < height; y += spacing) {
    for (let x = spacing; x < width; x += spacing) {
      for (let d = -3; d <= 3; d++) {
        blendPixel(out, width, height, x + d, y, 255, 255, 255, 0.55, isBgra);
        blendPixel(out, width, height, x, y + d, 255, 255, 255, 0.55, isBgra);
      }
    }
  }

  // Origin label
  drawLabel(out, width, height, 2, 2, '0', isBgra);

  return { buffer: out, spacing };
}
