import crypto from 'node:crypto';
import sharp from 'sharp';

export function makeGarmentId() {
  return `prenda-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

export async function normalizeInputImage(buffer) {
  return sharp(buffer)
    .rotate()
    .resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
}

export async function normalizeIronedImage(buffer) {
  return sharp(buffer)
    .rotate()
    .resize({ width: 900, height: 1200, fit: 'cover', position: 'center' })
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();
}
