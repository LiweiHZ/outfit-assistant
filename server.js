import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs/promises';
import {
  makeGarmentId as makeId,
  normalizeInputImage,
  normalizeIronedImage,
} from './lib/image-utils.js';
import {
  ROOT_DIR,
  getStoreDriver,
  isSupabaseReady,
  getAllGarments,
  getGarment,
  addGarment,
  updateGarment,
  deleteGarment,
  resetDemoGarments,
  saveImageFile,
  readStoredImage,
  readGarmentSourceBuffer,
  listImageFiles,
  replaceAllGarments,
  pruneUnusedImages,
} from './lib/store.js';
import {
  AVAILABLE_IMAGE_MODELS,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_TEXT_MODEL,
  DEFAULT_RECOMMEND_MODEL,
  VALID_CATEGORIES,
  detectKeyBackend,
  processGarmentWithGemini,
  ironGarmentImage,
  analyzeGarment,
  recommendOutfits,
} from './lib/gemini.js';
import { simulateGarmentProcessing } from './lib/simulate.js';
import { buildMarkdownExport, buildJsonExport } from './lib/export-format.js';

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const APP_MODE =
  String(process.env.APP_MODE || 'local').trim().toLowerCase() === 'production'
    ? 'production'
    : 'local';
const IS_PRODUCTION = APP_MODE === 'production';
const RECOMMEND_MODEL =
  String(process.env.GEMINI_RECOMMEND_MODEL || DEFAULT_RECOMMEND_MODEL).trim() ||
  DEFAULT_RECOMMEND_MODEL;
const SAFE_IMAGE_FILENAME = /^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/;

app.use(express.json({ limit: '2mb' }));

app.use((req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode >= 400 && req.path !== '/favicon.ico') {
      console.warn(`[HTTP ${res.statusCode}] ${req.method} ${req.originalUrl}`);
    }
  });
  next();
});

// Avoid 404 console noise for legacy /favicon.ico requests
app.get('/favicon.ico', (_req, res) => res.status(204).end());

app.use(
  '/demo',
  express.static(path.join(ROOT_DIR, 'public', 'demo'), {
    maxAge: '1d',
    etag: true,
    immutable: false,
  })
);
app.use(express.static(path.join(ROOT_DIR, 'public')));

const INDEX_HTML_URL = new URL('./public/index.html', import.meta.url);

app.get('/', async (_req, res) => {
  try {
    const html = await fs.readFile(INDEX_HTML_URL, 'utf8');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(html);
  } catch {
    return res.redirect(302, '/index.html');
  }
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024, files: 12 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Solo se permiten archivos de imagen (JPG, PNG, WebP o HEIC compatible).'));
    }
  },
});

const syncUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 15 * 1024 * 1024,
    files: 50,
    fieldSize: 10 * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype && file.mimetype.startsWith('image/')) {
      cb(null, true);
    } else {
      cb(new Error('Solo se permiten archivos de imagen en la sincronización.'));
    }
  },
});

function getServerApiKey() {
  return String(
    process.env.GEMINI_DIRECT_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      ''
  ).trim();
}

function resolveApiKey(req) {
  if (!IS_PRODUCTION) {
    const headerKey = String(req.headers['x-gemini-api-key'] || '').trim();
    if (headerKey) return headerKey;
  }
  return getServerApiKey();
}

function constantTimeEquals(a, b) {
  const hashA = crypto.createHash('sha256').update(String(a)).digest();
  const hashB = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function requireAdminSyncToken(req, res, next) {
  const expected = String(process.env.ADMIN_SYNC_TOKEN || '').trim();
  if (!expected) {
    return res.status(503).json({
      error: 'SYNC_NOT_CONFIGURED',
      message: 'ADMIN_SYNC_TOKEN no está configurado en el servidor.',
    });
  }

  const authHeader = String(req.headers.authorization || '').trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const provided = bearerMatch
    ? bearerMatch[1].trim()
    : String(req.headers['x-admin-sync-token'] || '').trim();

  if (!provided || !constantTimeEquals(provided, expected)) {
    return res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Token de sincronización inválido.',
    });
  }
  return next();
}

function formatGeminiError(err) {
  const rawBody =
    typeof err?.body === 'string'
      ? err.body
      : err?.body
        ? JSON.stringify(err.body)
        : '';
  const combined = `${String(err?.message || '')} ${rawBody}`.trim() || 'Error desconocido al procesar con Gemini.';

  if (/SERVICE_DISABLED|has not been used in project|is disabled/i.test(combined)) {
    return {
      status: 403,
      code: 'SERVICE_DISABLED',
      message: 'La API Generative Language no está habilitada en tu proyecto de Google Cloud. Crea la clave desde Google AI Studio.',
    };
  }
  if (/API_KEY_HTTP_REFERRER_BLOCKED|referer.*blocked|referrer.*blocked/i.test(combined)) {
    return {
      status: 403,
      code: 'API_KEY_HTTP_REFERRER_BLOCKED',
      message: 'La clave tiene restricciones de dominio HTTP (referrer) que bloquean peticiones desde el servidor local.',
    };
  }
  if (/ACCESS_TOKEN_TYPE_UNSUPPORTED/i.test(combined)) {
    return {
      status: 401,
      code: 'ACCESS_TOKEN_TYPE_UNSUPPORTED',
      message: 'Google devolvió ACCESS_TOKEN_TYPE_UNSUPPORTED para esta clave AQ. Si acabas de crearla espera 1 minuto y vuelve a probar, o revisa en Google Cloud Console → Credenciales que esté restringida a Generative Language API.',
    };
  }
  if (/API_KEY_INVALID|401|unauthenticated|invalid api key|api key not valid/i.test(combined)) {
    return { status: 401, code: 'INVALID_API_KEY', message: 'La clave API de Gemini no es válida o ha expirado.' };
  }
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(combined)) {
    return { status: 429, code: 'QUOTA_EXCEEDED', message: 'Has superado la cuota temporal de la API de Gemini. Espera unos segundos e inténtalo de nuevo.' };
  }
  if (/prepayment|credits.*depleted/i.test(combined)) {
    return {
      status: 402,
      code: 'CREDITS_DEPLETED',
      message:
        'Los créditos prepago de tu proyecto de Gemini API están agotados. Revisa tu saldo en Google AI Studio (https://aistudio.google.com/projects) o usa una clave de un proyecto con Free Tier activo.',
    };
  }
  if (/paid|billing|tier/i.test(combined)) {
    return { status: 402, code: 'PAID_TIER_REQUIRED', message: 'El modelo seleccionado requiere una clave de API de nivel de pago. Prueba con Nano Banana 2.1.' };
  }

  // Extract clean inner error message if @google/genai returned a JSON error body
  let cleanMessage = String(err?.message || err || 'Error desconocido al procesar con Gemini.');
  if (rawBody) {
    try {
      const parsed = JSON.parse(rawBody);
      const item = Array.isArray(parsed) ? parsed[0] : parsed;
      if (typeof item?.error?.message === 'string' && item.error.message.trim()) {
        cleanMessage = item.error.message.trim();
      }
    } catch {
      // Keep fallback message
    }
  }
  return { status: 500, code: 'GEMINI_ERROR', message: cleanMessage };
}

function sanitizePatch(body) {
  const patch = {};
  if (typeof body.nombre === 'string' && body.nombre.trim()) {
    patch.nombre = body.nombre.trim().slice(0, 120);
  }
  if (typeof body.categoria === 'string' && VALID_CATEGORIES.includes(body.categoria)) {
    patch.categoria = body.categoria;
  }
  if (typeof body.subtipo === 'string') {
    patch.subtipo = body.subtipo.trim().slice(0, 100);
  }
  if (typeof body.formalidad === 'string') {
    const valid = ['informal', 'casual_elegante', 'smart_casual', 'formal', 'deportivo'];
    if (valid.includes(body.formalidad)) patch.formalidad = body.formalidad;
  }
  if (Array.isArray(body.temporadas)) {
    const validT = ['primavera', 'verano', 'otoño', 'invierno'];
    patch.temporadas = body.temporadas.filter((t) => validT.includes(t));
  }
  if (Array.isArray(body.estilo)) {
    patch.estilo = body.estilo
      .map((s) => String(s).trim())
      .filter(Boolean)
      .slice(0, 6);
  }
  if (typeof body.resumen_para_ia === 'string') {
    patch.resumen_para_ia = body.resumen_para_ia.trim().slice(0, 1200);
  }
  if (typeof body.sugerencia_combinacion === 'string') {
    patch.sugerencia_combinacion = body.sugerencia_combinacion.trim().slice(0, 600);
  }
  if (body.colores && typeof body.colores === 'object') {
    const c = {};
    if (typeof body.colores.principal === 'string') c.principal = body.colores.principal.trim().slice(0, 60);
    if (typeof body.colores.principal_hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.colores.principal_hex.trim())) {
      c.principal_hex = body.colores.principal_hex.trim().toUpperCase();
    }
    if (['cálido', 'frío', 'neutro'].includes(body.colores.temperatura)) {
      c.temperatura = body.colores.temperatura;
    }
    if (['baja', 'media', 'alta'].includes(body.colores.saturacion)) {
      c.saturacion = body.colores.saturacion;
    }
    if (Array.isArray(body.colores.secundarios)) {
      c.secundarios = body.colores.secundarios.map((s) => String(s).trim()).filter(Boolean).slice(0, 5);
    }
    if (Array.isArray(body.colores.secundarios_hex)) {
      c.secundarios_hex = body.colores.secundarios_hex
        .filter((h) => /^#[0-9a-fA-F]{6}$/.test(String(h).trim()))
        .map((h) => String(h).trim().toUpperCase())
        .slice(0, 5);
    }
    if (Object.keys(c).length) patch.colores = c;
  }
  if (body.diseno && typeof body.diseno === 'object') {
    const d = {};
    if (typeof body.diseno.estampado === 'string') d.estampado = body.diseno.estampado.trim().slice(0, 120);
    if (typeof body.diseno.corte === 'string') d.corte = body.diseno.corte.trim().slice(0, 120);
    if (typeof body.diseno.tejido_aparente === 'string') {
      d.tejido_aparente = body.diseno.tejido_aparente.trim().slice(0, 120);
    }
    if (Array.isArray(body.diseno.detalles)) {
      d.detalles = body.diseno.detalles.map((s) => String(s).trim()).filter(Boolean).slice(0, 10);
    }
    if (Object.keys(d).length) patch.diseno = d;
  }
  return patch;
}

function handleStoreError(res, err, fallbackCode = 'STORE_ERROR') {
  if (err?.code === 'SUPABASE_NOT_CONFIGURED') {
    return res.status(503).json({ error: 'SUPABASE_NOT_CONFIGURED', message: err.message });
  }
  return res.status(500).json({ error: fallbackCode, message: err?.message || 'Error de almacenamiento.' });
}

// Serve garment images from active store (private Supabase Storage bucket or local disk)
app.get('/images/:filename', async (req, res) => {
  const filename = req.params.filename;
  if (!SAFE_IMAGE_FILENAME.test(filename)) {
    return res.status(400).json({ error: 'Nombre de imagen no válido.' });
  }
  try {
    const img = await readStoredImage(filename);
    if (!img) {
      return res.status(404).json({ error: 'Imagen no encontrada.' });
    }
    res.setHeader('Content-Type', img.contentType || 'image/jpeg');
    res.setHeader('Cache-Control', IS_PRODUCTION ? 'private, max-age=3600' : 'public, max-age=86400');
    return res.send(img.buffer);
  } catch (err) {
    return handleStoreError(res, err, 'IMAGE_READ_ERROR');
  }
});

app.get('/api/config', (_req, res) => {
  const hasServerKey = Boolean(getServerApiKey());
  res.json({
    appMode: APP_MODE,
    isProduction: IS_PRODUCTION,
    storeDriver: getStoreDriver(),
    supabaseReady: isSupabaseReady(),
    hasServerKey,
    allowBrowserApiKey: !IS_PRODUCTION,
    allowAiImageProcessing: !IS_PRODUCTION,
    recommendModel: RECOMMEND_MODEL,
    defaultImageModel: DEFAULT_IMAGE_MODEL,
    defaultTextModel: DEFAULT_TEXT_MODEL,
    availableImageModels: IS_PRODUCTION ? [] : AVAILABLE_IMAGE_MODELS,
  });
});

app.post('/api/verify-key', async (req, res) => {
  if (IS_PRODUCTION) {
    return res.status(403).json({
      ok: false,
      code: 'PRODUCTION_KEY_UI_DISABLED',
      message: 'La verificación de claves desde el navegador está desactivada en producción.',
    });
  }
  const headerKey = String(req.headers['x-gemini-api-key'] || '').trim();
  const apiKey = resolveApiKey(req);
  if (!apiKey) {
    return res.status(400).json({
      ok: false,
      code: 'NO_API_KEY',
      message: 'No hay ninguna clave configurada.',
    });
  }

  try {
    const detected = await detectKeyBackend(apiKey);
    if (detected.ok) {
      return res.json({
        ok: true,
        backend: detected.backend,
        source: headerKey ? 'browser' : 'server',
        message: `Conexión verificada correctamente (${detected.label}).`,
      });
    }

    const sErr = detected.studioErr;
    const vErr = detected.vertexErr;
    const studioIsInvalid = sErr && /API_KEY_INVALID/i.test(String(sErr.body || ''));
    const vertexHasSpecificNon401 =
      vErr &&
      vErr.status !== 401 &&
      /RESOURCE_EXHAUSTED|quota|PERMISSION_DENIED|SERVICE_DISABLED/i.test(String(vErr.body || ''));
    const chosen = studioIsInvalid && vertexHasSpecificNon401 ? vErr : sErr || vErr;
    const info = formatGeminiError({
      message: `HTTP ${chosen?.status || 401}`,
      body: chosen?.body || '',
    });
    return res.status(info.status).json({
      ok: false,
      code: info.code,
      message: info.message,
    });
  } catch (err) {
    const info = formatGeminiError(err);
    return res.status(info.status).json({
      ok: false,
      code: info.code,
      message: info.message,
    });
  }
});

app.get('/api/garments', async (_req, res) => {
  try {
    const garments = await getAllGarments();
    res.json({ garments });
  } catch (err) {
    handleStoreError(res, err, 'READ_ERROR');
  }
});

app.post('/api/garments/upload', (req, res, next) => {
  upload.array('photos', 12)(req, res, (err) => {
    if (err) {
      return res.status(400).json({ error: 'UPLOAD_ERROR', message: err.message });
    }
    return next();
  });
}, async (req, res) => {
  const files = req.files;
  if (!Array.isArray(files) || files.length === 0) {
    return res.status(400).json({ error: 'NO_FILES', message: 'Selecciona al menos una fotografía.' });
  }

  const mode = req.body?.mode === 'simulate' ? 'simulate' : 'ai';
  if (IS_PRODUCTION && mode === 'ai') {
    return res.status(403).json({
      error: 'PRODUCTION_AI_IMAGE_DISABLED',
      message:
        'El procesamiento de imágenes con IA está desactivado en modo producción. Procesa tus prendas en local con la skill wardrobe-ingest y sincroniza el catálogo.',
    });
  }
  const presentation = ['flatlay', 'folded', 'mannequin'].includes(req.body?.presentation)
    ? req.body.presentation
    : 'flatlay';
  const imageModel = String(req.body?.imageModel || DEFAULT_IMAGE_MODEL).trim();
  const apiKey = resolveApiKey(req);

  if (mode === 'ai' && !apiKey) {
    return res.status(401).json({
      error: 'NO_API_KEY',
      message:
        'Necesitas configurar tu clave de Gemini API para planchar y analizar prendas con IA real. También puedes probar el modo de simulación local.',
    });
  }

  const created = [];
  const errors = [];

  for (const file of files) {
    const id = makeId();
    try {
      const normalizedOrig = await normalizeInputImage(file.buffer);
      const originalUrl = await saveImageFile(`orig_${id}.jpg`, normalizedOrig);

      let ironedUrl;
      let analysis;
      let modelUsed;

      if (mode === 'simulate') {
        const sim = await simulateGarmentProcessing({
          imageBuffer: normalizedOrig,
          originalName: file.originalname,
          presentation,
        });
        ironedUrl = await saveImageFile(`ironed_${id}.jpg`, sim.ironedBuffer);
        analysis = sim.analysis;
        modelUsed = sim.modelUsed;
      } else {
        const aiResult = await processGarmentWithGemini({
          apiKey,
          imageBuffer: normalizedOrig,
          mimeType: 'image/jpeg',
          presentation,
          imageModel,
        });
        const cleanIroned = await normalizeIronedImage(aiResult.ironedBuffer);
        ironedUrl = await saveImageFile(`ironed_${id}.jpg`, cleanIroned);
        analysis = aiResult.analysis;
        modelUsed = aiResult.modelUsed;
      }

      const now = new Date().toISOString();
      const record = {
        id,
        ...analysis,
        presentation,
        sourceMode: mode === 'simulate' ? 'simulated' : 'gemini',
        imageModel: modelUsed,
        originalUrl,
        ironedUrl,
        isDemo: false,
        createdAt: now,
        updatedAt: now,
      };
      await addGarment(record);
      created.push(record);
    } catch (err) {
      const info = formatGeminiError(err);
      errors.push({ file: file.originalname, ...info });
      if (files.length === 1) {
        return res.status(info.status).json({ error: info.code, message: info.message });
      }
    }
  }

  if (created.length === 0 && errors.length > 0) {
    const first = errors[0];
    return res.status(first.status || 500).json({ error: first.code, message: first.message, errors });
  }

  return res.status(201).json({
    garments: created,
    garment: created[0],
    errors,
  });
});

app.post('/api/garments/:id/regenerate', async (req, res) => {
  if (IS_PRODUCTION) {
    return res.status(403).json({
      error: 'PRODUCTION_AI_IMAGE_DISABLED',
      message: 'La regeneración de imágenes con IA está desactivada en modo producción.',
    });
  }
  const garment = await getGarment(req.params.id);
  if (!garment) {
    return res.status(404).json({ error: 'NOT_FOUND', message: 'Prenda no encontrada.' });
  }

  const apiKey = resolveApiKey(req);
  if (!apiKey) {
    return res.status(401).json({
      error: 'NO_API_KEY',
      message: 'Configura tu clave de Gemini API para volver a planchar o analizar esta prenda con IA.',
    });
  }

  const presentation = ['flatlay', 'folded', 'mannequin'].includes(req.body?.presentation)
    ? req.body.presentation
    : garment.presentation || 'flatlay';
  const imageModel = String(req.body?.imageModel || DEFAULT_IMAGE_MODEL).trim();
  const reanalyze = req.body?.reanalyze !== false;

  try {
    const origBuffer = await readGarmentSourceBuffer(garment);
    const normalizedOrig = await normalizeInputImage(origBuffer);
    const imageBase64 = normalizedOrig.toString('base64');

    const ironedPromise = ironGarmentImage({
      apiKey,
      imageBase64,
      mimeType: 'image/jpeg',
      presentation,
      imageModel,
    });
    const analysisPromise = reanalyze
      ? analyzeGarment({ apiKey, imageBase64, mimeType: 'image/jpeg' })
      : Promise.resolve(null);

    const [ironed, analysis] = await Promise.all([ironedPromise, analysisPromise]);
    const cleanIroned = await normalizeIronedImage(ironed.buffer);
    const suffix = Date.now().toString(36);
    const newFilename = `ironed_${garment.id.replace(/[^a-zA-Z0-9_-]/g, '')}_${suffix}.jpg`;
    const ironedUrl = await saveImageFile(newFilename, cleanIroned);

    const patch = {
      ironedUrl,
      presentation,
      sourceMode: 'gemini',
      imageModel: ironed.modelUsed,
      ...(analysis || {}),
    };

    const updated = await updateGarment(garment.id, patch);
    return res.json({ garment: updated });
  } catch (err) {
    const info = formatGeminiError(err);
    return res.status(info.status).json({ error: info.code, message: info.message });
  }
});

app.patch('/api/garments/:id', async (req, res) => {
  try {
    const patch = sanitizePatch(req.body || {});
    const updated = await updateGarment(req.params.id, patch);
    if (!updated) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Prenda no encontrada.' });
    }
    return res.json({ garment: updated });
  } catch (err) {
    return handleStoreError(res, err, 'UPDATE_ERROR');
  }
});

app.delete('/api/garments/:id', async (req, res) => {
  try {
    const removed = await deleteGarment(req.params.id);
    if (!removed) {
      return res.status(404).json({ error: 'NOT_FOUND', message: 'Prenda no encontrada.' });
    }
    return res.json({ deletedId: removed.id });
  } catch (err) {
    return handleStoreError(res, err, 'DELETE_ERROR');
  }
});

app.post('/api/demo/reset', async (_req, res) => {
  try {
    const result = await resetDemoGarments();
    return res.json(result);
  } catch (err) {
    return handleStoreError(res, err, 'DEMO_RESET_ERROR');
  }
});

app.get('/api/export', async (req, res) => {
  const format = req.query.format === 'json' ? 'json' : 'md';
  const preset = String(req.query.preset || 'weekly5');
  const focusId = String(req.query.focus || '');
  const idsParam = String(req.query.ids || '').trim();

  let garments;
  try {
    garments = await getAllGarments();
  } catch (err) {
    return handleStoreError(res, err, 'EXPORT_READ_ERROR');
  }
  if (idsParam) {
    const allow = new Set(idsParam.split(',').map((s) => s.trim()).filter(Boolean));
    garments = garments.filter((g) => allow.has(g.id));
  }

  if (format === 'json') {
    const payload = JSON.stringify(buildJsonExport(garments), null, 2);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="mi-armario-outfits.json"');
    return res.send(payload);
  }

  const md = buildMarkdownExport(garments, { preset, focusGarmentId: focusId });
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="prompt-armario-outfits.md"');
  return res.send(md);
});

app.post('/api/outfits/recommend', async (req, res) => {
  const body = req.body && typeof req.body === 'object' ? req.body : {};
  const ocasion = String(body.ocasion || '').trim();
  const clima = String(body.clima || body.temporada || '').trim();
  const estilo = String(body.estilo || '').trim();
  const notas = String(body.notas || '').trim();
  const prendaProtagonistaId = String(body.prendaProtagonistaId || '').trim();
  const cantidad = Math.min(5, Math.max(1, Number.parseInt(body.cantidad, 10) || 3));

  let garments;
  try {
    garments = await getAllGarments();
  } catch (err) {
    return handleStoreError(res, err, 'RECOMMEND_READ_ERROR');
  }
  if (Array.isArray(body.garmentIds) && body.garmentIds.length > 0) {
    const allow = new Set(body.garmentIds.map((id) => String(id || '').trim()).filter(Boolean));
    garments = garments.filter((g) => allow.has(g.id));
  }

  if (garments.length < 2) {
    return res.status(400).json({
      error: 'NOT_ENOUGH_GARMENTS',
      message: 'Necesitas al menos 2 prendas en el armario para generar combinaciones de outfits.',
    });
  }

  if (prendaProtagonistaId && !garments.some((g) => g.id === prendaProtagonistaId)) {
    return res.status(400).json({
      error: 'INVALID_FOCUS_GARMENT',
      message: 'La prenda protagonista seleccionada no existe en el inventario activo.',
    });
  }

  const apiKey = resolveApiKey(req);
  if (!apiKey) {
    if (IS_PRODUCTION) {
      return res.status(503).json({
        error: 'SERVER_KEY_MISSING',
        message: 'El servidor de producción no tiene configurada GEMINI_API_KEY.',
      });
    }
    return res.status(401).json({
      error: 'NO_API_KEY',
      message: 'Configura tu clave de Gemini API en "API Gemini" o en .env para recomendar outfits.',
    });
  }

  try {
    const recommendation = await recommendOutfits({
      apiKey,
      garments,
      request: {
        ocasion,
        clima,
        estilo,
        cantidad,
        prendaProtagonistaId,
        notas,
      },
      model: RECOMMEND_MODEL,
    });

    const byId = new Map(garments.map((g) => [g.id, g]));
    const enrichedOutfits = recommendation.outfits.map((outfit) => ({
      ...outfit,
      prendas: outfit.prenda_ids
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map((g) => ({
          id: g.id,
          nombre: g.nombre,
          categoria: g.categoria,
          subtipo: g.subtipo,
          colores: g.colores,
          formalidad: g.formalidad,
          ironedUrl: g.ironedUrl,
          originalUrl: g.originalUrl,
        })),
    }));

    return res.json({
      modelUsed: recommendation.modelUsed,
      resumen_general: recommendation.resumen_general,
      outfits: enrichedOutfits,
      totalGarmentsConsidered: garments.length,
    });
  } catch (err) {
    const info = formatGeminiError(err);
    return res.status(info.status).json({ error: info.code, message: info.message });
  }
});

app.get('/api/admin/sync/status', requireAdminSyncToken, async (_req, res) => {
  try {
    const [garments, images] = await Promise.all([
      getAllGarments(),
      listImageFiles(),
    ]);
    return res.json({
      ok: true,
      appMode: APP_MODE,
      garmentCount: garments.length,
      images,
    });
  } catch (err) {
    return res.status(500).json({ error: 'SYNC_STATUS_ERROR', message: err.message });
  }
});

app.post(
  '/api/admin/sync',
  requireAdminSyncToken,
  (req, res, next) => {
    syncUpload.array('images', 50)(req, res, (err) => {
      if (err) {
        return res.status(400).json({ error: 'SYNC_UPLOAD_ERROR', message: err.message });
      }
      return next();
    });
  },
  async (req, res) => {
    try {
      const files = Array.isArray(req.files) ? req.files : [];
      const savedImages = [];

      for (const file of files) {
        const safeName = path.basename(String(file.originalname || ''));
        if (!SAFE_IMAGE_FILENAME.test(safeName)) {
          return res.status(400).json({
            error: 'INVALID_FILENAME',
            message: `Nombre de imagen no válido: "${safeName}".`,
          });
        }
        await saveImageFile(safeName, file.buffer);
        savedImages.push(safeName);
      }

      let garmentCount = null;
      let prunedImages = [];

      if (typeof req.body?.wardrobe === 'string' && req.body.wardrobe.trim()) {
        let parsed;
        try {
          parsed = JSON.parse(req.body.wardrobe);
        } catch {
          return res.status(400).json({
            error: 'INVALID_WARDROBE_JSON',
            message: 'El campo "wardrobe" no contiene un JSON válido.',
          });
        }

        const list = Array.isArray(parsed)
          ? parsed
          : Array.isArray(parsed?.garments)
            ? parsed.garments
            : null;
        if (!list) {
          return res.status(400).json({
            error: 'INVALID_WARDROBE_SCHEMA',
            message: 'El inventario debe ser un array de prendas o un objeto { garments: [...] }.',
          });
        }

        for (const item of list) {
          if (
            !item ||
            typeof item !== 'object' ||
            typeof item.id !== 'string' ||
            !item.id.trim() ||
            typeof item.nombre !== 'string' ||
            !item.nombre.trim()
          ) {
            return res.status(400).json({
              error: 'INVALID_GARMENT_RECORD',
              message: 'Cada prenda sincronizada debe tener "id" y "nombre" no vacíos.',
            });
          }
        }

        await replaceAllGarments(list);
        garmentCount = list.length;

        if (req.body?.pruneOrphans === 'true') {
          prunedImages = await pruneUnusedImages(list);
        }
      }

      return res.json({
        ok: true,
        savedImages,
        garmentCount,
        prunedImages,
      });
    } catch (err) {
      return res.status(500).json({ error: 'SYNC_ERROR', message: err.message });
    }
  }
);

if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(
      `Atelier · Mi Armario (${APP_MODE} · store=${getStoreDriver()}) listo en http://localhost:${PORT}`
    );
  });
}

export default app;
