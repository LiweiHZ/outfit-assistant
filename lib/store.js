import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDemoGarments } from './demo-seed.js';
import * as supabaseStore from './supabase-store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT_DIR, 'data');
export const IMAGES_DIR = path.join(DATA_DIR, 'images');
export const DB_PATH = path.join(DATA_DIR, 'wardrobe.json');
const SAFE_IMAGE_FILENAME = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/;

export function getStoreDriver() {
  return String(process.env.STORE_DRIVER || '').trim().toLowerCase() === 'supabase'
    ? 'supabase'
    : 'local';
}

export function isSupabaseReady() {
  return supabaseStore.isSupabaseConfigured();
}

function contentTypeForFilename(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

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

export async function readLocalWardrobe() {
  return readDbUnsafe();
}

export async function getAllGarments() {
  if (getStoreDriver() === 'supabase') return supabaseStore.getAllGarments();
  return readDbUnsafe();
}

export async function getGarment(id) {
  if (getStoreDriver() === 'supabase') return supabaseStore.getGarment(id);
  const garments = await readDbUnsafe();
  return garments.find((g) => g.id === id) ?? null;
}

export async function addGarment(record) {
  if (getStoreDriver() === 'supabase') return supabaseStore.addGarment(record);
  return enqueueWrite(async () => {
    const garments = await readDbUnsafe();
    const updated = [record, ...garments];
    await writeDbUnsafe(updated);
    return record;
  });
}

export async function updateGarment(id, patch) {
  if (getStoreDriver() === 'supabase') return supabaseStore.updateGarment(id, patch);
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
  if (getStoreDriver() === 'supabase') return supabaseStore.deleteGarment(id);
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
        if (SAFE_IMAGE_FILENAME.test(filename)) {
          await fs.unlink(path.join(IMAGES_DIR, filename)).catch(() => {});
        }
      }
    }
    return removed;
  });
}

export async function resetDemoGarments() {
  if (getStoreDriver() === 'supabase') return supabaseStore.resetDemoGarments();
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
  if (getStoreDriver() === 'supabase') return supabaseStore.saveImageFile(filename, buffer);
  await ensureDirs();
  if (!SAFE_IMAGE_FILENAME.test(filename)) {
    throw new Error('Nombre de archivo no válido.');
  }
  const dest = path.join(IMAGES_DIR, filename);
  await fs.writeFile(dest, buffer);
  return `/images/${filename}`;
}

export async function readStoredImage(filename) {
  if (!SAFE_IMAGE_FILENAME.test(filename)) return null;
  if (getStoreDriver() === 'supabase') return supabaseStore.readStoredImage(filename);
  const fullPath = path.join(IMAGES_DIR, filename);
  try {
    const buffer = await fs.readFile(fullPath);
    return { buffer, contentType: contentTypeForFilename(filename) };
  } catch (err) {
    if (err?.code === 'ENOENT') return null;
    throw err;
  }
}

export async function readGarmentSourceBuffer(garment) {
  if (getStoreDriver() === 'supabase') return supabaseStore.readGarmentSourceBuffer(garment);
  const url = garment.originalUrl;
  if (typeof url !== 'string') {
    throw new Error('La prenda no tiene imagen original.');
  }
  if (url.startsWith('/images/')) {
    const filename = path.basename(url);
    if (!SAFE_IMAGE_FILENAME.test(filename)) {
      throw new Error('Ruta de imagen no válida.');
    }
    return fs.readFile(path.join(IMAGES_DIR, filename));
  }
  if (url.startsWith('/demo/')) {
    const filename = path.basename(url);
    if (!SAFE_IMAGE_FILENAME.test(filename)) {
      throw new Error('Ruta de imagen demo no válida.');
    }
    return fs.readFile(path.join(ROOT_DIR, 'public', 'demo', filename));
  }
  throw new Error('Origen de imagen no soportado.');
}

export async function listLocalImageFiles() {
  await ensureDirs();
  const entries = await fs.readdir(IMAGES_DIR, { withFileTypes: true });
  const files = entries
    .filter((entry) => entry.isFile() && SAFE_IMAGE_FILENAME.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const results = [];
  for (const filename of files) {
    const fullPath = path.join(IMAGES_DIR, filename);
    const buffer = await fs.readFile(fullPath);
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    results.push({ filename, size: buffer.length, sha256 });
  }
  return results;
}

export async function listImageFiles() {
  if (getStoreDriver() === 'supabase') return supabaseStore.listImageFiles();
  return listLocalImageFiles();
}

export async function replaceAllGarments(garments) {
  if (getStoreDriver() === 'supabase') return supabaseStore.replaceAllGarments(garments);
  if (!Array.isArray(garments)) {
    throw new Error('La lista de prendas debe ser un array.');
  }
  return enqueueWrite(async () => {
    await writeDbUnsafe(garments);
    return garments;
  });
}

export async function pruneUnusedImages(garments) {
  if (getStoreDriver() === 'supabase') return supabaseStore.pruneUnusedImages(garments);
  await ensureDirs();
  const referenced = new Set();
  for (const g of garments || []) {
    for (const url of [g?.originalUrl, g?.ironedUrl]) {
      if (typeof url === 'string' && url.startsWith('/images/')) {
        const filename = path.basename(url);
        if (SAFE_IMAGE_FILENAME.test(filename)) {
          referenced.add(filename);
        }
      }
    }
  }

  const entries = await fs.readdir(IMAGES_DIR, { withFileTypes: true });
  const pruned = [];
  for (const entry of entries) {
    if (!entry.isFile() || !SAFE_IMAGE_FILENAME.test(entry.name)) continue;
    if (!referenced.has(entry.name)) {
      await fs.unlink(path.join(IMAGES_DIR, entry.name)).catch(() => {});
      pruned.push(entry.name);
    }
  }
  return pruned;
}
