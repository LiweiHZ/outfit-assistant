import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { createDemoGarments } from './demo-seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const SAFE_IMAGE_FILENAME = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/;

let cachedClient = null;
let cachedSignature = '';

function getConfig() {
  const url = String(process.env.SUPABASE_URL || '').trim();
  const secretKey = String(
    process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || ''
  ).trim();
  const bucket = String(process.env.SUPABASE_STORAGE_BUCKET || 'garments').trim() || 'garments';
  return { url, secretKey, bucket };
}

export function isSupabaseConfigured() {
  const { url, secretKey } = getConfig();
  return Boolean(url && secretKey);
}

function getSupabaseAdmin() {
  const { url, secretKey, bucket } = getConfig();
  if (!url || !secretKey) {
    const err = new Error(
      'Faltan SUPABASE_URL o SUPABASE_SECRET_KEY en las variables de entorno del servidor.'
    );
    err.code = 'SUPABASE_NOT_CONFIGURED';
    err.status = 503;
    throw err;
  }
  const sig = `${url}|${secretKey}`;
  if (!cachedClient || cachedSignature !== sig) {
    cachedClient = createClient(url, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    cachedSignature = sig;
  }
  return { client: cachedClient, bucket };
}

function contentTypeForFilename(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function toRow(garment) {
  const now = new Date().toISOString();
  return {
    id: garment.id,
    nombre: garment.nombre,
    categoria: garment.categoria,
    subtipo: garment.subtipo || '',
    colores: garment.colores || {},
    diseno: garment.diseno || {},
    estilo: Array.isArray(garment.estilo) ? garment.estilo : [],
    formalidad: garment.formalidad || 'casual_elegante',
    temporadas: Array.isArray(garment.temporadas) ? garment.temporadas : [],
    resumen_para_ia: garment.resumen_para_ia || '',
    sugerencia_combinacion: garment.sugerencia_combinacion || '',
    presentation: garment.presentation || 'flatlay',
    source_mode: garment.sourceMode || 'local-skill',
    image_model: garment.imageModel || '',
    original_url: garment.originalUrl || '',
    ironed_url: garment.ironedUrl || '',
    is_demo: Boolean(garment.isDemo),
    created_at: garment.createdAt || now,
    updated_at: garment.updatedAt || now,
  };
}

function fromRow(row) {
  return {
    id: row.id,
    nombre: row.nombre,
    categoria: row.categoria,
    subtipo: row.subtipo || '',
    colores: row.colores || {},
    diseno: row.diseno || {},
    estilo: Array.isArray(row.estilo) ? row.estilo : [],
    formalidad: row.formalidad || 'casual_elegante',
    temporadas: Array.isArray(row.temporadas) ? row.temporadas : [],
    resumen_para_ia: row.resumen_para_ia || '',
    sugerencia_combinacion: row.sugerencia_combinacion || '',
    presentation: row.presentation || 'flatlay',
    sourceMode: row.source_mode || 'local-skill',
    imageModel: row.image_model || '',
    originalUrl: row.original_url || '',
    ironedUrl: row.ironed_url || '',
    isDemo: Boolean(row.is_demo),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getAllGarments() {
  const { client } = getSupabaseAdmin();
  const { data, error } = await client
    .from('garments')
    .select('*')
    .order('created_at', { ascending: false });
  if (error) throw new Error(`Error al leer prendas en Supabase: ${error.message}`);

  if (!data || data.length === 0) {
    const demos = createDemoGarments();
    const { error: seedError } = await client
      .from('garments')
      .upsert(demos.map(toRow), { onConflict: 'id' });
    if (seedError) throw new Error(`Error al sembrar prendas de ejemplo en Supabase: ${seedError.message}`);
    return demos;
  }

  return data.map(fromRow);
}

export async function getGarment(id) {
  const { client } = getSupabaseAdmin();
  const { data, error } = await client
    .from('garments')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (error) throw new Error(`Error al consultar prenda en Supabase: ${error.message}`);
  return data ? fromRow(data) : null;
}

export async function addGarment(record) {
  const { client } = getSupabaseAdmin();
  const { error } = await client
    .from('garments')
    .upsert(toRow(record), { onConflict: 'id' });
  if (error) throw new Error(`Error al guardar prenda en Supabase: ${error.message}`);
  return record;
}

export async function updateGarment(id, patch) {
  const current = await getGarment(id);
  if (!current) return null;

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

  const { client } = getSupabaseAdmin();
  const { data, error } = await client
    .from('garments')
    .update(toRow(next))
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw new Error(`Error al actualizar prenda en Supabase: ${error.message}`);
  return fromRow(data);
}

export async function deleteGarment(id) {
  const existing = await getGarment(id);
  if (!existing) return null;

  const { client, bucket } = getSupabaseAdmin();
  const { error } = await client.from('garments').delete().eq('id', id);
  if (error) throw new Error(`Error al eliminar prenda en Supabase: ${error.message}`);

  const filenames = [];
  for (const url of [existing.originalUrl, existing.ironedUrl]) {
    if (typeof url === 'string' && url.startsWith('/images/')) {
      const filename = path.basename(url);
      if (SAFE_IMAGE_FILENAME.test(filename)) {
        filenames.push(filename);
      }
    }
  }
  if (filenames.length > 0) {
    await client.storage.from(bucket).remove(filenames).catch(() => {});
    await client.from('garment_image_hashes').delete().in('filename', filenames);
  }
  return existing;
}

export async function resetDemoGarments() {
  const { client } = getSupabaseAdmin();
  const existing = await getAllGarments();
  const existingIds = new Set(existing.map((g) => g.id));
  const missing = createDemoGarments().filter((d) => !existingIds.has(d.id));
  if (missing.length === 0) {
    return { restored: 0, garments: existing };
  }

  const { error } = await client
    .from('garments')
    .upsert(missing.map(toRow), { onConflict: 'id' });
  if (error) throw new Error(`Error al restaurar ejemplos en Supabase: ${error.message}`);

  const refreshed = await getAllGarments();
  return { restored: missing.length, garments: refreshed };
}

export async function saveImageFile(filename, buffer) {
  if (!SAFE_IMAGE_FILENAME.test(filename)) {
    throw new Error('Nombre de archivo no válido.');
  }
  const { client, bucket } = getSupabaseAdmin();
  const contentType = contentTypeForFilename(filename);
  const { error: uploadErr } = await client.storage
    .from(bucket)
    .upload(filename, buffer, {
      contentType,
      upsert: true,
      cacheControl: '3600',
    });
  if (uploadErr) {
    throw new Error(`Error al subir imagen "${filename}" a Supabase Storage: ${uploadErr.message}`);
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const { error: hashErr } = await client
    .from('garment_image_hashes')
    .upsert(
      {
        filename,
        sha256,
        size_bytes: buffer.length,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'filename' }
    );
  if (hashErr) {
    throw new Error(`Error al registrar hash de "${filename}": ${hashErr.message}`);
  }

  return `/images/${filename}`;
}

export async function readStoredImage(filename) {
  if (!SAFE_IMAGE_FILENAME.test(filename)) return null;
  const { client, bucket } = getSupabaseAdmin();
  const { data, error } = await client.storage.from(bucket).download(filename);
  if (error || !data) {
    const status = error?.statusCode || error?.status;
    if (status === 404 || /not found|object not found/i.test(String(error?.message || ''))) {
      return null;
    }
    if (error) {
      throw new Error(`Error al leer imagen "${filename}" desde Supabase Storage: ${error.message}`);
    }
    return null;
  }
  const arrayBuf = await data.arrayBuffer();
  return {
    buffer: Buffer.from(arrayBuf),
    contentType: data.type || contentTypeForFilename(filename),
  };
}

export async function readGarmentSourceBuffer(garment) {
  const url = garment.originalUrl;
  if (typeof url !== 'string') {
    throw new Error('La prenda no tiene imagen original.');
  }
  if (url.startsWith('/images/')) {
    const filename = path.basename(url);
    const img = await readStoredImage(filename);
    if (!img) {
      throw new Error(`Imagen no encontrada en Supabase Storage: ${filename}`);
    }
    return img.buffer;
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

export async function listImageFiles() {
  const { client } = getSupabaseAdmin();
  const { data, error } = await client
    .from('garment_image_hashes')
    .select('filename, sha256, size_bytes')
    .order('filename', { ascending: true });
  if (error) throw new Error(`Error al listar imágenes en Supabase: ${error.message}`);
  return (data || []).map((row) => ({
    filename: row.filename,
    size: row.size_bytes,
    sha256: row.sha256,
  }));
}

export async function replaceAllGarments(garments) {
  if (!Array.isArray(garments)) {
    throw new Error('La lista de prendas debe ser un array.');
  }
  const { client } = getSupabaseAdmin();

  if (garments.length > 0) {
    const { error: upsertErr } = await client
      .from('garments')
      .upsert(garments.map(toRow), { onConflict: 'id' });
    if (upsertErr) {
      throw new Error(`Error al actualizar prendas en Supabase: ${upsertErr.message}`);
    }
  }

  const keepIds = new Set(garments.map((g) => g.id));
  const { data: existingRows, error: listErr } = await client
    .from('garments')
    .select('id');
  if (listErr) {
    throw new Error(`Error al consultar prendas existentes en Supabase: ${listErr.message}`);
  }

  const toDelete = (existingRows || [])
    .map((r) => r.id)
    .filter((id) => !keepIds.has(id));
  if (toDelete.length > 0) {
    const { error: delErr } = await client
      .from('garments')
      .delete()
      .in('id', toDelete);
    if (delErr) {
      throw new Error(`Error al limpiar prendas obsoletas en Supabase: ${delErr.message}`);
    }
  }

  return garments;
}

export async function pruneUnusedImages(garments) {
  const { client, bucket } = getSupabaseAdmin();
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

  const known = new Set();
  const { data: hashRows } = await client.from('garment_image_hashes').select('filename');
  for (const r of hashRows || []) known.add(r.filename);

  const { data: storageObjs } = await client.storage.from(bucket).list('', { limit: 1000 });
  for (const obj of storageObjs || []) {
    if (obj?.name && SAFE_IMAGE_FILENAME.test(obj.name)) known.add(obj.name);
  }

  const orphans = [...known].filter((name) => !referenced.has(name));
  if (orphans.length > 0) {
    await client.storage.from(bucket).remove(orphans).catch(() => {});
    await client.from('garment_image_hashes').delete().in('filename', orphans);
  }
  return orphans;
}
