#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  ROOT_DIR,
  addGarment,
  saveImageFile,
} from '../lib/store.js';
import {
  GARMENT_ANALYSIS_SCHEMA,
  VALID_CATEGORIES,
  sanitizeAnalysis,
} from '../lib/gemini.js';
import {
  makeGarmentId,
  normalizeInputImage,
  normalizeIronedImage,
} from '../lib/image-utils.js';

const VALID_PRESENTATIONS = ['flatlay', 'folded', 'mannequin'];
const VALID_FORMALITIES = ['informal', 'casual_elegante', 'smart_casual', 'formal', 'deportivo'];
const VALID_SEASONS = ['primavera', 'verano', 'otoño', 'invierno'];
const HEX_REGEX = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function printHelp() {
  console.log(`
Uso:
  node scripts/ingest-garment.mjs --original <ruta> --ironed <ruta> (--analysis-file <ruta> | --analysis <json|->) [opciones]

Script 100% offline para normalizar e insertar en data/wardrobe.json una prenda
ya analizada y planchada localmente (sin llamadas de red ni GEMINI_API_KEY).

Opciones obligatorias:
  --original <ruta>         Ruta de la fotografía original de la prenda.
  --ironed <ruta>           Ruta de la imagen planchada generada (estudio 3:4).
  --analysis-file <ruta>    Ruta al archivo JSON con el análisis de la prenda.
  --analysis <json|->       JSON inline de análisis, o "-" para leer desde stdin.

Opciones opcionales:
  --presentation <modo>     flatlay | folded | mannequin (por defecto: flatlay).
  --image-model <nombre>    Etiqueta del generador (por defecto: antigravity-local-skill).
  --processed-dir <ruta>    Carpeta destino del original (por defecto: inbox/procesadas).
  --keep-original           No mover la foto original a inbox/procesadas.
  -h, --help                Mostrar esta ayuda y salir.
`.trim());
}

function parseArgs(argv) {
  const opts = {
    original: null,
    ironed: null,
    analysisFile: null,
    analysisInline: null,
    presentation: 'flatlay',
    imageModel: 'antigravity-local-skill',
    processedDir: path.join(ROOT_DIR, 'inbox', 'procesadas'),
    keepOriginal: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const readValue = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Falta el valor para la opción "${arg}".`);
      }
      i += 1;
      return argv[i];
    };

    switch (arg) {
      case '-h':
      case '--help':
        opts.help = true;
        break;
      case '--original':
        opts.original = readValue();
        break;
      case '--ironed':
        opts.ironed = readValue();
        break;
      case '--analysis-file':
        opts.analysisFile = readValue();
        break;
      case '--analysis':
        opts.analysisInline = readValue();
        break;
      case '--presentation':
        opts.presentation = readValue();
        break;
      case '--image-model':
        opts.imageModel = readValue();
        break;
      case '--processed-dir':
        opts.processedDir = readValue();
        break;
      case '--keep-original':
        opts.keepOriginal = true;
        break;
      default:
        throw new Error(`Opción desconocida: "${arg}". Usa --help para ver las opciones.`);
    }
  }

  return opts;
}

function stripBom(text) {
  return String(text ?? '').replace(/^\uFEFF/, '');
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function isPlainObject(val) {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function isNonEmptyString(val) {
  return typeof val === 'string' && val.trim().length > 0;
}

function validateAnalysis(raw) {
  const errors = [];

  if (!isPlainObject(raw)) {
    return ['El análisis JSON debe ser un objeto plano no nulo.'];
  }

  // Verificar presencia de las claves requeridas en GARMENT_ANALYSIS_SCHEMA
  const requiredTop = Array.isArray(GARMENT_ANALYSIS_SCHEMA?.required)
    ? GARMENT_ANALYSIS_SCHEMA.required
    : [];
  for (const key of requiredTop) {
    if (!(key in raw)) {
      errors.push(`Falta el campo obligatorio "${key}".`);
    }
  }

  for (const field of ['nombre', 'subtipo', 'resumen_para_ia', 'sugerencia_combinacion']) {
    if (!isNonEmptyString(raw[field])) {
      errors.push(`"${field}" debe ser un texto no vacío.`);
    }
  }

  if (!VALID_CATEGORIES.includes(raw.categoria)) {
    errors.push(
      `"categoria" inválida (${JSON.stringify(raw.categoria)}). Valores permitidos: ${VALID_CATEGORIES.join(', ')}.`
    );
  }

  if (!VALID_FORMALITIES.includes(raw.formalidad)) {
    errors.push(
      `"formalidad" inválida (${JSON.stringify(raw.formalidad)}). Valores permitidos: ${VALID_FORMALITIES.join(', ')}.`
    );
  }

  if (!isPlainObject(raw.colores)) {
    errors.push('"colores" debe ser un objeto.');
  } else {
    if (!isNonEmptyString(raw.colores.principal)) {
      errors.push('"colores.principal" debe ser un texto no vacío.');
    }
    if (
      typeof raw.colores.principal_hex !== 'string' ||
      !HEX_REGEX.test(raw.colores.principal_hex.trim())
    ) {
      errors.push(
        `"colores.principal_hex" inválido (${JSON.stringify(raw.colores.principal_hex)}). Usa formato #RRGGBB.`
      );
    }
    if ('secundarios' in raw.colores && !Array.isArray(raw.colores.secundarios)) {
      errors.push('"colores.secundarios" debe ser un array.');
    }
    if ('secundarios_hex' in raw.colores && !Array.isArray(raw.colores.secundarios_hex)) {
      errors.push('"colores.secundarios_hex" debe ser un array.');
    } else if (Array.isArray(raw.colores.secundarios_hex)) {
      for (const h of raw.colores.secundarios_hex) {
        if (typeof h !== 'string' || !HEX_REGEX.test(h.trim())) {
          errors.push(`"colores.secundarios_hex" contiene un valor inválido: ${JSON.stringify(h)}.`);
        }
      }
    }
    if ('temperatura' in raw.colores && !['cálido', 'frío', 'neutro'].includes(raw.colores.temperatura)) {
      errors.push(
        `"colores.temperatura" inválida (${JSON.stringify(raw.colores.temperatura)}). Valores permitidos: cálido, frío, neutro.`
      );
    }
    if ('saturacion' in raw.colores && !['baja', 'media', 'alta'].includes(raw.colores.saturacion)) {
      errors.push(
        `"colores.saturacion" inválida (${JSON.stringify(raw.colores.saturacion)}). Valores permitidos: baja, media, alta.`
      );
    }
  }

  if (!isPlainObject(raw.diseno)) {
    errors.push('"diseno" debe ser un objeto.');
  } else {
    for (const field of ['estampado', 'corte', 'tejido_aparente']) {
      if (!isNonEmptyString(raw.diseno[field])) {
        errors.push(`"diseno.${field}" debe ser un texto no vacío.`);
      }
    }
    if ('detalles' in raw.diseno && !Array.isArray(raw.diseno.detalles)) {
      errors.push('"diseno.detalles" debe ser un array.');
    }
  }

  if ('estilo' in raw && !Array.isArray(raw.estilo)) {
    errors.push('"estilo" debe ser un array.');
  }

  if (!Array.isArray(raw.temporadas) || raw.temporadas.length === 0) {
    errors.push('"temporadas" debe ser un array no vacío.');
  } else {
    const invalidSeasons = raw.temporadas.filter((t) => !VALID_SEASONS.includes(t));
    if (invalidSeasons.length > 0) {
      errors.push(
        `"temporadas" contiene valores inválidos (${invalidSeasons.join(', ')}). Permitidos: ${VALID_SEASONS.join(', ')}.`
      );
    }
  }

  return errors;
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function moveOriginalFile(origPath, processedDir, garmentId) {
  const resolvedOrig = path.resolve(origPath);
  const resolvedDir = path.resolve(processedDir);
  await fs.mkdir(resolvedDir, { recursive: true });

  const base = path.basename(resolvedOrig);
  let destPath = path.join(resolvedDir, base);
  if (await pathExists(destPath)) {
    const parsed = path.parse(base);
    destPath = path.join(resolvedDir, `${parsed.name}_${garmentId}${parsed.ext}`);
  }

  if (path.resolve(destPath) === resolvedOrig) {
    return destPath;
  }

  try {
    await fs.rename(resolvedOrig, destPath);
  } catch (err) {
    if (err?.code === 'EXDEV') {
      await fs.copyFile(resolvedOrig, destPath);
      await fs.unlink(resolvedOrig);
    } else {
      throw err;
    }
  }
  return destPath;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  const cliErrors = [];
  if (!opts.original) cliErrors.push('Falta --original <ruta>.');
  if (!opts.ironed) cliErrors.push('Falta --ironed <ruta>.');
  if (!opts.analysisFile && opts.analysisInline === null) {
    cliErrors.push('Debes proporcionar --analysis-file <ruta> o --analysis <json|->.');
  }
  if (opts.analysisFile && opts.analysisInline !== null) {
    cliErrors.push('Usa solo uno de --analysis-file o --analysis.');
  }
  if (!VALID_PRESENTATIONS.includes(opts.presentation)) {
    cliErrors.push(
      `--presentation inválido ("${opts.presentation}"). Valores permitidos: ${VALID_PRESENTATIONS.join(', ')}.`
    );
  }
  if (cliErrors.length > 0) {
    console.error(`Error de argumentos:\n- ${cliErrors.join('\n- ')}`);
    process.exit(1);
  }

  // 1. Leer y validar el JSON de análisis antes de tocar data/ o mover archivos
  let rawAnalysisText;
  if (opts.analysisFile) {
    rawAnalysisText = await fs.readFile(path.resolve(opts.analysisFile), 'utf8');
  } else if (opts.analysisInline === '-') {
    rawAnalysisText = await readStdin();
  } else {
    rawAnalysisText = opts.analysisInline;
  }

  let parsedAnalysis;
  try {
    const cleaned = stripBom(rawAnalysisText)
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    parsedAnalysis = JSON.parse(cleaned);
  } catch (err) {
    console.error(`El JSON de análisis no es válido: ${err.message}`);
    process.exit(1);
  }

  const validationErrors = validateAnalysis(parsedAnalysis);
  if (validationErrors.length > 0) {
    console.error(
      `Validación de esquema fallida (no se modificó data/ ni inbox/):\n- ${validationErrors.join('\n- ')}`
    );
    process.exit(1);
  }

  const analysis = sanitizeAnalysis(parsedAnalysis);

  // 2. Leer y normalizar ambas imágenes con sharp
  const origPath = path.resolve(opts.original);
  const ironedPath = path.resolve(opts.ironed);
  const [origBuffer, ironedBuffer] = await Promise.all([
    fs.readFile(origPath),
    fs.readFile(ironedPath),
  ]);

  const [normalizedOrig, normalizedIroned] = await Promise.all([
    normalizeInputImage(origBuffer),
    normalizeIronedImage(ironedBuffer),
  ]);

  // 3. Persistir imágenes e insertar registro en data/wardrobe.json
  const id = makeGarmentId();
  const [originalUrl, ironedUrl] = await Promise.all([
    saveImageFile(`orig_${id}.jpg`, normalizedOrig),
    saveImageFile(`ironed_${id}.jpg`, normalizedIroned),
  ]);

  const now = new Date().toISOString();
  const record = {
    id,
    ...analysis,
    presentation: opts.presentation,
    sourceMode: 'local-skill',
    imageModel: opts.imageModel.trim() || 'antigravity-local-skill',
    originalUrl,
    ironedUrl,
    isDemo: false,
    createdAt: now,
    updatedAt: now,
  };

  await addGarment(record);

  // 4. Mover la foto original a inbox/procesadas (salvo --keep-original)
  let movedOriginalTo = null;
  if (!opts.keepOriginal) {
    movedOriginalTo = await moveOriginalFile(origPath, opts.processedDir, id);
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        id: record.id,
        nombre: record.nombre,
        categoria: record.categoria,
        presentation: record.presentation,
        sourceMode: record.sourceMode,
        originalUrl: record.originalUrl,
        ironedUrl: record.ironedUrl,
        movedOriginalTo,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(`Error al ingerir la prenda: ${err?.message || err}`);
  process.exit(1);
});
