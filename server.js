import 'dotenv/config';
import express from 'express';
import multer from 'multer';
import sharp from 'sharp';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs/promises';
import {
  ROOT_DIR,
  IMAGES_DIR,
  getAllGarments,
  getGarment,
  addGarment,
  updateGarment,
  deleteGarment,
  resetDemoGarments,
  saveImageFile,
  readGarmentSourceBuffer,
} from './lib/store.js';
import {
  AVAILABLE_IMAGE_MODELS,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_TEXT_MODEL,
  VALID_CATEGORIES,
  detectKeyBackend,
  processGarmentWithGemini,
  ironGarmentImage,
  analyzeGarment,
} from './lib/gemini.js';
import { simulateGarmentProcessing } from './lib/simulate.js';
import { buildMarkdownExport, buildJsonExport } from './lib/export-format.js';

const app = express();
const PORT = Number(process.env.PORT) || 3000;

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

function resolveApiKey(req) {
  const headerKey = String(req.headers['x-gemini-api-key'] || '').trim();
  if (headerKey) return headerKey;
  const envKey = String(
    process.env.GEMINI_DIRECT_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      ''
  ).trim();
  return envKey;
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

function makeId() {
  return `prenda-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
}

async function normalizeInputImage(buffer) {
  return sharp(buffer)
    .rotate()
    .resize({ width: 1400, height: 1400, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();
}

async function normalizeIronedImage(buffer) {
  return sharp(buffer)
    .rotate()
    .resize({ width: 900, height: 1200, fit: 'cover', position: 'center' })
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();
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

// Serve locally persisted garment images strictly validated against path traversal
app.get('/images/:filename', async (req, res) => {
  const filename = req.params.filename;
  if (!/^[a-zA-Z0-9_-]+\.(jpg|jpeg|png|webp)$/.test(filename)) {
    return res.status(400).json({ error: 'Nombre de imagen no válido.' });
  }
  const fullPath = path.join(IMAGES_DIR, filename);
  try {
    await fs.access(fullPath);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.sendFile(fullPath);
  } catch {
    return res.status(404).json({ error: 'Imagen no encontrada.' });
  }
});

app.get('/api/config', (_req, res) => {
  const hasServerKey = Boolean(
    String(
      process.env.GEMINI_DIRECT_KEY ||
        process.env.GEMINI_API_KEY ||
        process.env.GOOGLE_API_KEY ||
        ''
    ).trim()
  );
  res.json({
    hasServerKey,
    defaultImageModel: DEFAULT_IMAGE_MODEL,
    defaultTextModel: DEFAULT_TEXT_MODEL,
    availableImageModels: AVAILABLE_IMAGE_MODELS,
  });
});

app.post('/api/verify-key', async (req, res) => {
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
    res.status(500).json({ error: 'READ_ERROR', message: err.message });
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
  const patch = sanitizePatch(req.body || {});
  const updated = await updateGarment(req.params.id, patch);
  if (!updated) {
    return res.status(404).json({ error: 'NOT_FOUND', message: 'Prenda no encontrada.' });
  }
  return res.json({ garment: updated });
});

app.delete('/api/garments/:id', async (req, res) => {
  const removed = await deleteGarment(req.params.id);
  if (!removed) {
    return res.status(404).json({ error: 'NOT_FOUND', message: 'Prenda no encontrada.' });
  }
  return res.json({ deletedId: removed.id });
});

app.post('/api/demo/reset', async (_req, res) => {
  const result = await resetDemoGarments();
  res.json(result);
});

app.get('/api/export', async (req, res) => {
  const format = req.query.format === 'json' ? 'json' : 'md';
  const preset = String(req.query.preset || 'weekly5');
  const focusId = String(req.query.focus || '');
  const idsParam = String(req.query.ids || '').trim();

  let garments = await getAllGarments();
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

app.listen(PORT, () => {
  console.log(`Atelier · Mi Armario listo en http://localhost:${PORT}`);
});
