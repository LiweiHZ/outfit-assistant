#!/usr/bin/env node
import 'dotenv/config';
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  readLocalWardrobe,
  listLocalImageFiles,
  IMAGES_DIR,
} from '../lib/store.js';
import * as supabaseStore from '../lib/supabase-store.js';

const SAFE_IMAGE_FILENAME = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/;

function printHelp() {
  console.log(`
Uso:
  node scripts/sync-prod.mjs [opciones]

Sincroniza de forma incremental data/wardrobe.json y las imágenes nuevas o
modificadas de data/images/ hacia producción.

Modos (--mode):
  auto      Usa Supabase directo si existen SUPABASE_URL y SUPABASE_SECRET_KEY
            en el entorno; si no, usa el endpoint HTTP protegido.
  supabase  Sube directo a Postgres + bucket privado de Supabase Storage
            (sin límite de 4.5 MB ni fricción con Vercel Authentication).
  http      Usa GET/POST /api/admin/sync con ADMIN_SYNC_TOKEN.

Opciones:
  --mode <auto|supabase|http>  Modo de sincronización (por defecto: auto).
  --url <url>                  URL base de producción (env: PROD_APP_URL).
  --token <token>              Token Bearer para modo http (env: ADMIN_SYNC_TOKEN).
  --bypass-secret <secreto>    Cabecera x-vercel-protection-bypass (env: VERCEL_AUTOMATION_BYPASS_SECRET).
  --batch-size <1..25>         Imágenes por lote en modo http (por defecto: 10).
  --prune                      Eliminar en producción imágenes huérfanas no referenciadas.
  --dry-run                    Mostrar qué se subiría sin modificar producción.
  -h, --help                   Mostrar esta ayuda y salir.
`.trim());
}

function parseArgs(argv) {
  const opts = {
    mode: 'auto',
    url: process.env.PROD_APP_URL || '',
    token: process.env.ADMIN_SYNC_TOKEN || '',
    bypassSecret: process.env.VERCEL_AUTOMATION_BYPASS_SECRET || '',
    batchSize: 10,
    prune: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const readValue = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Falta el valor para "${arg}".`);
      }
      i += 1;
      return argv[i];
    };

    switch (arg) {
      case '-h':
      case '--help':
        opts.help = true;
        break;
      case '--mode': {
        const mode = readValue().toLowerCase();
        if (!['auto', 'supabase', 'http'].includes(mode)) {
          throw new Error('--mode debe ser auto, supabase o http.');
        }
        opts.mode = mode;
        break;
      }
      case '--url':
        opts.url = readValue();
        break;
      case '--token':
        opts.token = readValue();
        break;
      case '--bypass-secret':
        opts.bypassSecret = readValue();
        break;
      case '--batch-size': {
        const n = Number.parseInt(readValue(), 10);
        if (!Number.isFinite(n) || n < 1 || n > 25) {
          throw new Error('--batch-size debe ser un entero entre 1 y 25.');
        }
        opts.batchSize = n;
        break;
      }
      case '--prune':
        opts.prune = true;
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      default:
        throw new Error(`Opción desconocida: "${arg}". Usa --help para ver opciones.`);
    }
  }

  return opts;
}

function mimeForFilename(filename) {
  const ext = path.extname(filename).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'image/jpeg';
}

function collectReferencedImageNames(garments) {
  const refs = new Set();
  for (const g of garments) {
    for (const url of [g?.originalUrl, g?.ironedUrl]) {
      if (typeof url === 'string' && url.startsWith('/images/')) {
        const filename = path.basename(url);
        if (SAFE_IMAGE_FILENAME.test(filename)) {
          refs.add(filename);
        }
      }
    }
  }
  return refs;
}

async function readErrorBody(res) {
  const text = await res.text().catch(() => '');
  try {
    const parsed = JSON.parse(text);
    if (parsed?.message) return parsed.message;
  } catch {
    // ignore JSON error
  }
  return text || `HTTP ${res.status}`;
}

async function syncViaSupabase(garments, candidates, opts) {
  if (!supabaseStore.isSupabaseConfigured()) {
    throw new Error(
      'Faltan SUPABASE_URL y SUPABASE_SECRET_KEY (o SUPABASE_SERVICE_ROLE_KEY) para sincronizar con Supabase.'
    );
  }

  const remoteImages = await supabaseStore.listImageFiles();
  const remoteByName = new Map(remoteImages.map((img) => [img.filename, img.sha256]));

  const toUpload = candidates.filter((img) => remoteByName.get(img.filename) !== img.sha256);
  const skippedCount = candidates.length - toUpload.length;

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: 'supabase',
          dryRun: true,
          targetUrl: process.env.SUPABASE_URL,
          localGarmentCount: garments.length,
          imagesToUpload: toUpload.map((i) => i.filename),
          imagesSkipped: skippedCount,
          pruneRequested: opts.prune,
        },
        null,
        2
      )
    );
    return;
  }

  for (const img of toUpload) {
    const buffer = await fs.readFile(path.join(IMAGES_DIR, img.filename));
    await supabaseStore.saveImageFile(img.filename, buffer);
  }

  await supabaseStore.replaceAllGarments(garments);
  const prunedImages = opts.prune ? await supabaseStore.pruneUnusedImages(garments) : [];

  console.log(
    JSON.stringify(
      {
        ok: true,
        mode: 'supabase',
        targetUrl: process.env.SUPABASE_URL,
        garmentCount: garments.length,
        imagesUploaded: toUpload.length,
        imagesSkipped: skippedCount,
        prunedImages,
      },
      null,
      2
    )
  );
}

async function syncViaHttp(garments, candidates, opts) {
  const baseUrl = String(opts.url || '').trim().replace(/\/+$/, '');
  const token = String(opts.token || '').trim();

  if (!baseUrl) {
    throw new Error('Falta la URL de producción. Configura PROD_APP_URL o pasa --url <url>.');
  }
  if (!token) {
    throw new Error('Falta el token de sincronización. Configura ADMIN_SYNC_TOKEN o pasa --token <token>.');
  }

  const authHeaders = { Authorization: `Bearer ${token}` };
  if (opts.bypassSecret) {
    authHeaders['x-vercel-protection-bypass'] = opts.bypassSecret;
  }

  const statusRes = await fetch(`${baseUrl}/api/admin/sync/status`, {
    method: 'GET',
    headers: authHeaders,
  });
  if (!statusRes.ok) {
    throw new Error(`No se pudo consultar estado remoto (${statusRes.status}): ${await readErrorBody(statusRes)}`);
  }
  const remoteStatus = await statusRes.json();
  const remoteByName = new Map(
    (remoteStatus.images || []).map((img) => [img.filename, img.sha256])
  );

  const toUpload = candidates.filter((img) => remoteByName.get(img.filename) !== img.sha256);
  const skippedCount = candidates.length - toUpload.length;

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          mode: 'http',
          dryRun: true,
          targetUrl: baseUrl,
          remoteGarmentCount: remoteStatus.garmentCount ?? 0,
          localGarmentCount: garments.length,
          imagesToUpload: toUpload.map((i) => i.filename),
          imagesSkipped: skippedCount,
          pruneRequested: opts.prune,
        },
        null,
        2
      )
    );
    return;
  }

  let totalUploaded = 0;
  let prunedImages = [];

  if (toUpload.length === 0) {
    const form = new FormData();
    form.append('wardrobe', JSON.stringify(garments));
    if (opts.prune) form.append('pruneOrphans', 'true');

    const res = await fetch(`${baseUrl}/api/admin/sync`, {
      method: 'POST',
      headers: authHeaders,
      body: form,
    });
    if (!res.ok) {
      throw new Error(`Error al sincronizar catálogo (${res.status}): ${await readErrorBody(res)}`);
    }
    const data = await res.json();
    prunedImages = data.prunedImages || [];
  } else {
    for (let i = 0; i < toUpload.length; i += opts.batchSize) {
      const batch = toUpload.slice(i, i + opts.batchSize);
      const isLastBatch = i + opts.batchSize >= toUpload.length;
      const form = new FormData();

      for (const img of batch) {
        const buffer = await fs.readFile(path.join(IMAGES_DIR, img.filename));
        const blob = new Blob([buffer], { type: mimeForFilename(img.filename) });
        form.append('images', blob, img.filename);
      }

      if (isLastBatch) {
        form.append('wardrobe', JSON.stringify(garments));
        if (opts.prune) form.append('pruneOrphans', 'true');
      }

      const res = await fetch(`${baseUrl}/api/admin/sync`, {
        method: 'POST',
        headers: authHeaders,
        body: form,
      });
      if (!res.ok) {
        throw new Error(`Error al subir lote (${res.status}): ${await readErrorBody(res)}`);
      }
      const data = await res.json();
      totalUploaded += Array.isArray(data.savedImages) ? data.savedImages.length : batch.length;
      if (isLastBatch) {
        prunedImages = data.prunedImages || [];
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        mode: 'http',
        targetUrl: baseUrl,
        garmentCount: garments.length,
        imagesUploaded: totalUploaded,
        imagesSkipped: skippedCount,
        prunedImages,
      },
      null,
      2
    )
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  const [garments, localImages] = await Promise.all([
    readLocalWardrobe(),
    listLocalImageFiles(),
  ]);
  const referencedNames = collectReferencedImageNames(garments);
  const candidates = localImages.filter((img) => referencedNames.has(img.filename));

  const resolvedMode =
    opts.mode === 'auto'
      ? supabaseStore.isSupabaseConfigured()
        ? 'supabase'
        : 'http'
      : opts.mode;

  if (resolvedMode === 'supabase') {
    await syncViaSupabase(garments, candidates, opts);
  } else {
    await syncViaHttp(garments, candidates, opts);
  }
}

main().catch((err) => {
  console.error(`Error en sync:prod: ${err?.message || err}`);
  process.exit(1);
});
