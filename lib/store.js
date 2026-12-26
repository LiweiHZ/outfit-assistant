import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDemoGarments } from './demo-seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const IMAGES_DIR = path.join(DATA_DIR, 'images');
export const DB_PATH = path.join(DATA_DIR, 'wardrobe.json');

let writeQueue = Promise.resolve();

async function ensureDirs() {
  await fs.mkdir(IMAGES_DIR, { recursive: true });
}

async function readDbUnsafe() {
  await ensureDirs();
  try {
    const raw = await fs.readFile(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed;
    if (Array.isArray(parsed?.garments)) return parsed.garments;
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      throw err;
    }
  }
  const seeded = createDemoGarments();
  await writeDbUnsafe(seeded);
  return seeded;
}

async function writeDbUnsafe(garments) {
  await ensureDirs();
  const tmpPath = `${DB_PATH}.${process.pid}.${Date.now()}.tmp`;
  const payload = JSON.stringify({ version: 1, garments }, null, 2);
  await fs.writeFile(tmpPath, payload, 'utf8');
  await fs.rename(tmpPath, DB_PATH);
}

function enqueueWrite(fn) {
  const next = writeQueue.then(fn, fn);
  writeQueue = next.catch(() => {});
  return next;
}

export async function getAllGarments() {
  return readDbUnsafe();
}

export async function getGarment(id) {
  const garments = await readDbUnsafe();
  return garments.find((g) => g.id === id) ?? null;
}

export async function addGarment(record) {
  return enqueueWrite(async () => {
    const garments = await readDbUnsafe();
    const updated = [record, ...garments];
    await writeDbUnsafe(updated);
    return record;
  });
}

export async function updateGarment(id, patch) {
  return enqueueWrite(async () => {
    const garments = await readDbUnsafe();
    const idx = garments.findIndex((g) => g.id === id);
    if (idx === -1) return null;
    const current = garments[idx];
    const next = {
      ...current,
      ...patch,
      id: current.id,
      createdAt: current.createdAt,
      updatedAt: new Date().toISOString(),
    };
    if (patch.colores) {
      next.colores = { ...current.colores, ...patch.colores };
    }
    if (patch.diseno) {
      next.diseno = { ...current.diseno, ...patch.diseno };
    }
    garments[idx] = next;
    await writeDbUnsafe(garments);
    return next;
  });
}

export async function deleteGarment(id) {
  return enqueueWrite(async () => {
    const garments = await readDbUnsafe();
    const idx = garments.findIndex((g) => g.id === id);
    if (idx === -1) return null;
    const [removed] = garments.splice(idx, 1);
    await writeDbUnsafe(garments);

    // Only unlink files inside data/images/, never public/demo/
    for (const url of [removed.originalUrl, removed.ironedUrl]) {
      if (typeof url === 'string' && url.startsWith('/images/')) {
        const filename = path.basename(url);
        if (/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(filename)) {
          await fs.unlink(path.join(IMAGES_DIR, filename)).catch(() => {});
        }
      }
    }
    return removed;
  });
}

export async function resetDemoGarments() {
  return enqueueWrite(async () => {
    const garments = await readDbUnsafe();
    const existingIds = new Set(garments.map((g) => g.id));
    const demos = createDemoGarments();
    const missing = demos.filter((d) => !existingIds.has(d.id));
    if (missing.length === 0) {
      return { restored: 0, garments };
    }
    const updated = [...garments, ...missing];
    await writeDbUnsafe(updated);
    return { restored: missing.length, garments: updated };
  });
}

export async function saveImageFile(filename, buffer) {
  await ensureDirs();
  if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(filename)) {
    throw new Error('Nombre de archivo no válido.');
  }
  const dest = path.join(IMAGES_DIR, filename);
  await fs.writeFile(dest, buffer);
  return `/images/${filename}`;
}

export async function readGarmentSourceBuffer(garment) {
  const url = garment.originalUrl;
  if (typeof url !== 'string') {
    throw new Error('La prenda no tiene imagen original.');
  }
  if (url.startsWith('/images/')) {
    const filename = path.basename(url);
    if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(filename)) {
      throw new Error('Ruta de imagen no válida.');
    }
    return fs.readFile(path.join(IMAGES_DIR, filename));
  }
  if (url.startsWith('/demo/')) {
    const filename = path.basename(url);
    if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(filename)) {
      throw new Error('Ruta de imagen demo no válida.');
    }
    return fs.readFile(path.join(ROOT_DIR, 'public', 'demo', filename));
  }
  throw new Error('Origen de imagen no soportado.');
}
