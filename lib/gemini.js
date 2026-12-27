import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';

const backendCache = new Map();

function hashKey(apiKey) {
  return crypto.createHash('sha256').update(String(apiKey)).digest('hex');
}

export async function detectKeyBackend(apiKey) {
  const cleanKey = String(apiKey || '').trim();
  const keyHash = hashKey(cleanKey);
  if (backendCache.has(keyHash)) {
    return backendCache.get(keyHash);
  }

  let studioErr = null;
  let vertexErr = null;

  // 1. Probe Google AI Studio (generativelanguage.googleapis.com)
  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': cleanKey,
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'ok' }] }],
          generationConfig: { maxOutputTokens: 4 },
        }),
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (res.ok) {
      const hit = { ok: true, backend: 'aistudio', label: 'Google AI Studio' };
      backendCache.set(keyHash, hit);
      return hit;
    }
    studioErr = { status: res.status, body: await res.text() };
  } catch (err) {
    studioErr = { status: 500, body: String(err?.message || err) };
  }

  // 2. Probe Vertex AI / Gemini Platform Express Mode (aiplatform.googleapis.com)
  const vertexCandidates = ['gemini-3.8-flash', 'gemini-3-flash-preview'];
  for (const textModel of vertexCandidates) {
    try {
      const res = await fetch(
        `https://aiplatform.googleapis.com/v1/publishers/google/models/${textModel}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cleanKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: 'ok' }] }],
            generationConfig: { maxOutputTokens: 4 },
          }),
          signal: AbortSignal.timeout(15_000),
        }
      );
      if (res.ok) {
        const hit = {
          ok: true,
          backend: 'vertex_express',
          label: 'Vertex AI Express Mode',
          textModel,
        };
        backendCache.set(keyHash, hit);
        return hit;
      }
      vertexErr = { status: res.status, body: await res.text() };
      // Only try the fallback model when the first model ID isn't available (404)
      if (res.status !== 404) break;
    } catch (err) {
      vertexErr = { status: 500, body: String(err?.message || err) };
      break;
    }
  }

  return { ok: false, studioErr, vertexErr };
}

export const DEFAULT_IMAGE_MODEL = 'gemini-nano-banana-2.1';
export const DEFAULT_TEXT_MODEL = 'gemini-helium';
export const DEFAULT_RECOMMEND_MODEL = 'gemini-3.5-flash-lite';

export const OUTFIT_RECOMMENDATION_SCHEMA = {
  type: 'object',
  properties: {
    resumen_general: {
      type: 'string',
      description: 'Resumen breve en español de la propuesta estilística general.',
    },
    outfits: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          titulo: {
            type: 'string',
            description: 'Título corto y evocador del outfit en español.',
          },
          prenda_ids: {
            type: 'array',
            items: { type: 'string' },
            description: 'IDs exactos de las prendas del inventario que componen el outfit.',
          },
          explicacion_cromatica: {
            type: 'string',
            description: 'Explicación breve en español de la armonía cromática usando colores y tonos.',
          },
          explicacion_estilistica: {
            type: 'string',
            description: 'Por qué funcionan juntas estas piezas en corte, tejido, formalidad y ocasión.',
          },
          consejo_estilismo: {
            type: 'string',
            description: 'Consejo práctico de estilismo o qué calzado/accesorio sumar si no está en la lista.',
          },
          paleta_hex: {
            type: 'array',
            items: { type: 'string' },
            description: 'Lista de códigos HEX (#RRGGBB) representativos del outfit.',
          },
        },
        required: [
          'titulo',
          'prenda_ids',
          'explicacion_cromatica',
          'explicacion_estilistica',
          'consejo_estilismo',
          'paleta_hex',
        ],
      },
    },
  },
  required: ['resumen_general', 'outfits'],
};

export const AVAILABLE_IMAGE_MODELS = [
  {
    id: 'gemini-nano-banana-2.1',
    label: 'Nano Banana 2.1 (Recomendado)',
    description: 'Equilibrio entre fidelidad, planchado realista y velocidad.',
  },
  {
    id: 'gemini-3.1-flash-lite-image',
    label: 'Nano Banana 2 Lite (Rápido)',
    description: 'Ideal para digitalizar lotes grandes rápidamente.',
  },
  {
    id: 'gemini-nano-banana-3',
    label: 'Nano Banana 3 (Alta precisión · Nivel de pago)',
    description: 'Máxima fidelidad de texturas y costuras (requiere API de pago).',
  },
];

export const VALID_CATEGORIES = [
  'parte_superior',
  'parte_inferior',
  'vestido_enterizo',
  'abrigo_chaqueta',
  'calzado',
  'accesorio',
];

export const GARMENT_ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    nombre: {
      type: 'string',
      description: 'Nombre breve y descriptivo en español de la prenda (ej. Camisa de lino arena).',
    },
    categoria: {
      type: 'string',
      enum: VALID_CATEGORIES,
    },
    subtipo: {
      type: 'string',
      description: 'Tipo concreto de prenda (ej. Camisa abotonada de manga larga, Pantalón chino).',
    },
    colores: {
      type: 'object',
      properties: {
        principal: { type: 'string', description: 'Nombre del color principal en español.' },
        principal_hex: {
          type: 'string',
          description: 'Código hexadecimal estimado del color principal (#RRGGBB).',
        },
        secundarios: {
          type: 'array',
          items: { type: 'string' },
          description: 'Colores secundarios o de detalles (botones, costuras, estampado).',
        },
        secundarios_hex: {
          type: 'array',
          items: { type: 'string' },
          description: 'Códigos hexadecimales correspondientes a los colores secundarios.',
        },
        temperatura: {
          type: 'string',
          enum: ['cálido', 'frío', 'neutro'],
        },
        saturacion: {
          type: 'string',
          enum: ['baja', 'media', 'alta'],
        },
      },
      required: ['principal', 'principal_hex', 'secundarios', 'secundarios_hex', 'temperatura', 'saturacion'],
    },
    diseno: {
      type: 'object',
      properties: {
        estampado: { type: 'string', description: 'Estampado o motivo visual (ej. Liso, rayas finas, cuadros).' },
        corte: { type: 'string', description: 'Silueta y ajuste aparente (ej. Corte recto relajado).' },
        tejido_aparente: { type: 'string', description: 'Material y textura visual (ej. Lino lavado, punto acanalado).' },
        detalles: {
          type: 'array',
          items: { type: 'string' },
          description: 'Lista de detalles de confección: cuello, bolsillos, botones, cierres, bajo.',
        },
      },
      required: ['estampado', 'corte', 'tejido_aparente', 'detalles'],
    },
    estilo: {
      type: 'array',
      items: { type: 'string' },
      description: 'De 2 a 4 etiquetas de estilo en español.',
    },
    formalidad: {
      type: 'string',
      enum: ['informal', 'casual_elegante', 'smart_casual', 'formal', 'deportivo'],
    },
    temporadas: {
      type: 'array',
      items: {
        type: 'string',
        enum: ['primavera', 'verano', 'otoño', 'invierno'],
      },
    },
    resumen_para_ia: {
      type: 'string',
      description:
        'Resumen conciso y denso en datos visuales (2-3 frases en español) diseñado para que otra IA genere outfits combinando esta prenda.',
    },
    sugerencia_combinacion: {
      type: 'string',
      description: '1 frase breve en español con recomendaciones cromáticas o de prendas para combinarla.',
    },
  },
  required: [
    'nombre',
    'categoria',
    'subtipo',
    'colores',
    'diseno',
    'estilo',
    'formalidad',
    'temporadas',
    'resumen_para_ia',
    'sugerencia_combinacion',
  ],
};

function createClient(apiKey, imageModel) {
  if (imageModel === 'gemini-nano-banana-3') {
    return new GoogleGenAI({
      apiKey,
      httpOptions: { apiVersion: 'v1beta', timeout: 300_000 },
    });
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: 120_000 },
  });
}

export function buildIronPrompt(presentation = 'flatlay') {
  const layoutInstructions = {
    flatlay:
      'Preséntala completamente estirada, simétrica y ordenada en plano cenital de estudio (flat-lay vista desde arriba), con mangas o perneras alineadas de forma limpia y botones o cremalleras cerrados.',
    folded:
      'Preséntala perfectamente planchada y doblada con precisión geométrica estilo boutique minimalista, vista frontal ligeramente cenital, mostrando el cuello o detalle principal centrado.',
    mannequin:
      'Preséntala perfectamente planchada y estructurada con efecto maniquí invisible de catálogo e-commerce (ghost mannequin), vista frontal centrada y simétrica, conservando la caída natural de la prenda.',
  };

  const modeText = layoutInstructions[presentation] || layoutInstructions.flatlay;

  return [
    'Reproduce exactamente la misma prenda de la fotografía adjunta, transformándola en una fotografía profesional de catálogo de moda.',
    'La prenda debe aparecer recién planchada y vaporizada, completamente libre de arrugas y pliegues desordenados.',
    modeText,
    'Sitúala centrada con margen generoso sobre un fondo liso y continuo color piedra cálido (#F1EDE6).',
    'Usa iluminación suave y difusa de estudio con una sombra de contacto muy sutil. Elimina por completo cualquier fondo, cama, silla, suelo o desorden original.',
    'Conserva con absoluta fidelidad el color exacto, el estampado, la textura del tejido, el corte, los botones, los bolsillos y las costuras originales.',
    'No añadas perchas, etiquetas inventadas, logotipos nuevos, manos, personas ni marcas de agua.',
  ].join(' ');
}

function normalizeHex(val, fallback = '#8C857B') {
  if (typeof val !== 'string') return fallback;
  const trimmed = val.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return fallback;
}

function parseJsonSafe(rawText) {
  const cleaned = String(rawText ?? '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  return JSON.parse(cleaned);
}

export function sanitizeAnalysis(raw) {
  const categoria = VALID_CATEGORIES.includes(raw?.categoria) ? raw.categoria : 'parte_superior';
  const temp = ['cálido', 'frío', 'neutro'].includes(raw?.colores?.temperatura)
    ? raw.colores.temperatura
    : 'neutro';
  const sat = ['baja', 'media', 'alta'].includes(raw?.colores?.saturacion)
    ? raw.colores.saturacion
    : 'baja';
  const formalidad = [
    'informal',
    'casual_elegante',
    'smart_casual',
    'formal',
    'deportivo',
  ].includes(raw?.formalidad)
    ? raw.formalidad
    : 'casual_elegante';

  const temporadasValid = ['primavera', 'verano', 'otoño', 'invierno'];
  const temporadas = Array.isArray(raw?.temporadas)
    ? raw.temporadas.filter((t) => temporadasValid.includes(t))
    : ['primavera', 'otoño'];

  const secNames = Array.isArray(raw?.colores?.secundarios)
    ? raw.colores.secundarios.filter((s) => typeof s === 'string' && s.trim()).slice(0, 5)
    : [];
  const secHex = Array.isArray(raw?.colores?.secundarios_hex)
    ? raw.colores.secundarios_hex.map((h) => normalizeHex(h, '#B8AFA3')).slice(0, 5)
    : [];

  return {
    nombre: typeof raw?.nombre === 'string' && raw.nombre.trim() ? raw.nombre.trim() : 'Prenda catalogada',
    categoria,
    subtipo: typeof raw?.subtipo === 'string' ? raw.subtipo.trim() : 'Prenda de vestir',
    colores: {
      principal: typeof raw?.colores?.principal === 'string' ? raw.colores.principal.trim() : 'Neutro',
      principal_hex: normalizeHex(raw?.colores?.principal_hex),
      secundarios: secNames,
      secundarios_hex: secHex,
      temperatura: temp,
      saturacion: sat,
    },
    diseno: {
      estampado: typeof raw?.diseno?.estampado === 'string' ? raw.diseno.estampado.trim() : 'Liso',
      corte: typeof raw?.diseno?.corte === 'string' ? raw.diseno.corte.trim() : 'Corte regular',
      tejido_aparente:
        typeof raw?.diseno?.tejido_aparente === 'string' ? raw.diseno.tejido_aparente.trim() : 'Tejido mixto',
      detalles: Array.isArray(raw?.diseno?.detalles)
        ? raw.diseno.detalles.filter((d) => typeof d === 'string' && d.trim()).slice(0, 8)
        : [],
    },
    estilo: Array.isArray(raw?.estilo)
      ? raw.estilo.filter((s) => typeof s === 'string' && s.trim()).slice(0, 5)
      : ['Casual'],
    formalidad,
    temporadas: temporadas.length > 0 ? temporadas : ['primavera', 'otoño'],
    resumen_para_ia:
      typeof raw?.resumen_para_ia === 'string' ? raw.resumen_para_ia.trim() : '',
    sugerencia_combinacion:
      typeof raw?.sugerencia_combinacion === 'string' ? raw.sugerencia_combinacion.trim() : '',
  };
}

function extractImageFromInteraction(interaction) {
  if (interaction?.output_image?.data) {
    return {
      data: interaction.output_image.data,
      mimeType: interaction.output_image.mime_type || 'image/jpeg',
    };
  }
  const steps = Array.isArray(interaction?.steps) ? interaction.steps : [];
  for (let i = steps.length - 1; i >= 0; i -= 1) {
    const step = steps[i];
    if (step?.type !== 'model_output' || !Array.isArray(step.content)) continue;
    for (let j = step.content.length - 1; j >= 0; j -= 1) {
      const item = step.content[j];
      if (item?.type === 'image' && item.data) {
        return {
          data: item.data,
          mimeType: item.mime_type || 'image/jpeg',
        };
      }
    }
  }
  return null;
}

export async function ironGarmentImage({
  apiKey,
  imageBase64,
  mimeType = 'image/jpeg',
  presentation = 'flatlay',
  imageModel = DEFAULT_IMAGE_MODEL,
  backend = null,
}) {
  const allowedIds = new Set(AVAILABLE_IMAGE_MODELS.map((m) => m.id));
  const selectedModel = allowedIds.has(imageModel) ? imageModel : DEFAULT_IMAGE_MODEL;

  let resolvedBackend = backend;
  if (!resolvedBackend) {
    const detected = await detectKeyBackend(apiKey);
    resolvedBackend = detected.ok ? detected.backend : 'aistudio';
  }

  if (resolvedBackend === 'vertex_express') {
    const ai = new GoogleGenAI({
      vertexai: true,
      apiKey,
      httpOptions: { timeout: 180_000 },
    });
    const candidates = [...new Set([selectedModel, 'gemini-3.1-flash-image', 'gemini-3-pro-image'])];
    let lastErr = null;
    for (const modelCandidate of candidates) {
      try {
        const resp = await ai.models.generateContent({
          model: modelCandidate,
          contents: [
            { text: buildIronPrompt(presentation) },
            { inlineData: { mimeType, data: imageBase64 } },
          ],
          config: {
            responseModalities: ['IMAGE'],
            imageConfig: { aspectRatio: '3:4', imageSize: '1K' },
          },
        });
        const parts = resp?.candidates?.[0]?.content?.parts || [];
        const imgPart = parts.find((p) => p?.inlineData?.data);
        if (!imgPart?.inlineData?.data) {
          throw new Error('Gemini (Vertex Express) no devolvió una imagen generada. Inténtalo de nuevo o prueba otro modelo.');
        }
        return {
          buffer: Buffer.from(imgPart.inlineData.data, 'base64'),
          mimeType: imgPart.inlineData.mimeType || 'image/jpeg',
          modelUsed: modelCandidate,
        };
      } catch (err) {
        const combined = `${String(err?.message || '')} ${typeof err?.body === 'string' ? err.body : ''}`;
        const isNotFound = err?.status === 404 || err?.statusCode === 404 || /404|NOT_FOUND/i.test(combined);
        lastErr = err;
        if (!isNotFound) throw err;
      }
    }
    throw lastErr || new Error('No se encontró un modelo de imagen disponible en Vertex AI Express Mode.');
  }

  const ai = createClient(apiKey, selectedModel);

  const responseFormat =
    selectedModel === 'gemini-nano-banana-3'
      ? { type: 'image', aspect_ratio: '3:4', image_size: '1K', mime_type: 'image/png' }
      : { type: 'image', aspect_ratio: '3:4', image_size: '1K', mime_type: 'image/jpeg' };

  const interaction = await ai.interactions.create({
    model: selectedModel,
    input: [
      { type: 'text', text: buildIronPrompt(presentation) },
      { type: 'image', mime_type: mimeType, data: imageBase64 },
    ],
    response_format: responseFormat,
  });

  const extracted = extractImageFromInteraction(interaction);
  if (!extracted) {
    throw new Error('Gemini no devolvió una imagen generada. Inténtalo de nuevo o prueba otro modelo.');
  }

  return {
    buffer: Buffer.from(extracted.data, 'base64'),
    mimeType: extracted.mimeType,
    modelUsed: selectedModel,
  };
}

export async function analyzeGarment({
  apiKey,
  imageBase64,
  mimeType = 'image/jpeg',
  backend = null,
  vertexTextModel = null,
}) {
  let resolvedBackend = backend;
  let resolvedVertexModel = vertexTextModel;
  if (!resolvedBackend) {
    const detected = await detectKeyBackend(apiKey);
    resolvedBackend = detected.ok ? detected.backend : 'aistudio';
    if (!resolvedVertexModel && detected.textModel) {
      resolvedVertexModel = detected.textModel;
    }
  }

  const prompt = [
    'Analiza con precisión esta fotografía de una prenda de ropa para crear su ficha técnica en un armario digital.',
    'Ignora el fondo, arrugas temporales y objetos del entorno; describe únicamente la prenda.',
    'Estima los colores reales en luz neutra (con códigos HEX aproximados en formato #RRGGBB).',
    'Redacta todo en español natural y claro. El campo "resumen_para_ia" debe ser compacto y rico en atributos cromáticos y de diseño para que otro modelo de IA pueda proponer outfits coherentes.',
  ].join(' ');

  if (resolvedBackend === 'vertex_express') {
    const ai = new GoogleGenAI({
      vertexai: true,
      apiKey,
      httpOptions: { timeout: 120_000 },
    });
    const resp = await ai.models.generateContent({
      model: resolvedVertexModel || 'gemini-3.8-flash',
      contents: [
        { text: prompt },
        { inlineData: { mimeType, data: imageBase64 } },
      ],
      config: {
        responseMimeType: 'application/json',
        responseJsonSchema: GARMENT_ANALYSIS_SCHEMA,
      },
    });
    const rawText = resp?.text;
    if (!rawText) {
      throw new Error('Gemini (Vertex Express) no devolvió el análisis estructurado de la prenda.');
    }
    return sanitizeAnalysis(parseJsonSafe(rawText));
  }

  const ai = createClient(apiKey, DEFAULT_TEXT_MODEL);
  const interaction = await ai.interactions.create({
    model: DEFAULT_TEXT_MODEL,
    input: [
      { type: 'text', text: prompt },
      { type: 'image', mime_type: mimeType, data: imageBase64 },
    ],
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: GARMENT_ANALYSIS_SCHEMA,
    },
  });

  const rawText = interaction?.output_text;
  if (!rawText) {
    throw new Error('Gemini no devolvió el análisis estructurado de la prenda.');
  }

  const parsed = parseJsonSafe(rawText);
  return sanitizeAnalysis(parsed);
}

export async function processGarmentWithGemini({
  apiKey,
  imageBuffer,
  mimeType = 'image/jpeg',
  presentation = 'flatlay',
  imageModel = DEFAULT_IMAGE_MODEL,
}) {
  const imageBase64 = imageBuffer.toString('base64');
  const detected = await detectKeyBackend(apiKey);
  const backend = detected.ok ? detected.backend : 'aistudio';
  const vertexTextModel = detected.textModel || 'gemini-3.8-flash';

  const [ironed, analysis] = await Promise.all([
    ironGarmentImage({ apiKey, imageBase64, mimeType, presentation, imageModel, backend }),
    analyzeGarment({ apiKey, imageBase64, mimeType, backend, vertexTextModel }),
  ]);

  return {
    ironedBuffer: ironed.buffer,
    ironedMimeType: ironed.mimeType,
    modelUsed: ironed.modelUsed,
    analysis,
  };
}

export function serializeGarmentsForRecommend(garments) {
  return (Array.isArray(garments) ? garments : []).map((g) => ({
    id: g.id,
    nombre: g.nombre,
    categoria: g.categoria,
    subtipo: g.subtipo || '',
    colores: {
      principal: g.colores?.principal || '',
      principal_hex: g.colores?.principal_hex || '',
      secundarios: Array.isArray(g.colores?.secundarios) ? g.colores.secundarios : [],
      temperatura: g.colores?.temperatura || '',
      saturacion: g.colores?.saturacion || '',
    },
    tejido: g.diseno?.tejido_aparente || '',
    corte: g.diseno?.corte || '',
    estampado: g.diseno?.estampado || '',
    formalidad: g.formalidad || '',
    temporadas: Array.isArray(g.temporadas) ? g.temporadas : [],
    estilo: Array.isArray(g.estilo) ? g.estilo : [],
    resumen_para_ia: g.resumen_para_ia || '',
  }));
}

export function sanitizeOutfitRecommendations(raw, garments, requestedCount) {
  const byId = new Map((garments || []).map((g) => [g.id, g]));
  const rawOutfits = Array.isArray(raw?.outfits) ? raw.outfits : [];
  const cleanOutfits = [];

  for (const item of rawOutfits) {
    if (!item || typeof item !== 'object') continue;
    const rawIds = Array.isArray(item.prenda_ids) ? item.prenda_ids : [];
    const uniqueValidIds = [];
    const seen = new Set();
    for (const id of rawIds) {
      const cleanId = typeof id === 'string' ? id.trim() : '';
      if (!cleanId || seen.has(cleanId) || !byId.has(cleanId)) continue;
      seen.add(cleanId);
      uniqueValidIds.push(cleanId);
    }
    if (uniqueValidIds.length === 0) continue;

    let palette = Array.isArray(item.paleta_hex)
      ? [...new Set(item.paleta_hex.map((h) => normalizeHex(h, '')).filter(Boolean))].slice(0, 6)
      : [];
    if (palette.length === 0) {
      palette = [
        ...new Set(
          uniqueValidIds
            .map((id) => normalizeHex(byId.get(id)?.colores?.principal_hex, ''))
            .filter(Boolean)
        ),
      ].slice(0, 6);
    }

    cleanOutfits.push({
      titulo:
        typeof item.titulo === 'string' && item.titulo.trim()
          ? item.titulo.trim().slice(0, 120)
          : `Look ${cleanOutfits.length + 1}`,
      prenda_ids: uniqueValidIds,
      explicacion_cromatica:
        typeof item.explicacion_cromatica === 'string' ? item.explicacion_cromatica.trim() : '',
      explicacion_estilistica:
        typeof item.explicacion_estilistica === 'string' ? item.explicacion_estilistica.trim() : '',
      consejo_estilismo:
        typeof item.consejo_estilismo === 'string' ? item.consejo_estilismo.trim() : '',
      paleta_hex: palette,
    });

    if (cleanOutfits.length >= requestedCount) break;
  }

  if (cleanOutfits.length === 0) {
    throw new Error('Gemini no devolvió ningún outfit con IDs válidos del inventario.');
  }

  return {
    resumen_general:
      typeof raw?.resumen_general === 'string' && raw.resumen_general.trim()
        ? raw.resumen_general.trim()
        : `Se proponen ${cleanOutfits.length} combinaciones basadas en tu armario.`,
    outfits: cleanOutfits,
  };
}

export async function recommendOutfits({
  apiKey,
  garments,
  request = {},
  model = null,
  backend = null,
}) {
  const selectedModel =
    String(model || process.env.GEMINI_RECOMMEND_MODEL || DEFAULT_RECOMMEND_MODEL).trim() ||
    DEFAULT_RECOMMEND_MODEL;

  const requestedCount = Math.min(5, Math.max(1, Number.parseInt(request.cantidad, 10) || 3));
  const ocasion = String(request.ocasion || '').trim() || 'Uso diario equilibrado';
  const clima = String(request.clima || request.temporada || '').trim() || 'Versátil / entretiempo';
  const estilo = String(request.estilo || '').trim() || 'Abierto según el armario';
  const notas = String(request.notas || '').trim();
  const focusId = String(request.prendaProtagonistaId || '').trim();
  const focusGarment = focusId ? garments.find((g) => g.id === focusId) : null;

  let resolvedBackend = backend;
  if (!resolvedBackend) {
    const detected = await detectKeyBackend(apiKey);
    resolvedBackend = detected.ok ? detected.backend : 'aistudio';
  }

  const systemInstruction = [
    'Eres un estilista personal experto en colorimetría, siluetas y texturas.',
    'Tu tarea es proponer outfits coherentes utilizando EXCLUSIVAMENTE los IDs exactos de las prendas del inventario JSON proporcionado.',
    'Nunca inventes prendas ni IDs inexistentes. Si falta calzado, abrigo o accesorio en el inventario, menciónalo únicamente dentro de "consejo_estilismo" sin añadir IDs inventados.',
    'Cada outfit debe justificar la armonía cromática (citando nombres de color y códigos HEX reales), el equilibrio de cortes/tejidos/formalidad y su adecuación a la ocasión y clima.',
    'Responde siempre en español natural y en el formato JSON estructurado solicitado.',
  ].join(' ');

  const inventoryJson = JSON.stringify(serializeGarmentsForRecommend(garments));
  const userLines = [
    `Genera exactamente ${requestedCount} ${requestedCount === 1 ? 'outfit' : 'outfits'} distintos.`,
    `- Ocasión: ${ocasion}`,
    `- Clima / estación: ${clima}`,
    `- Estilo deseado: ${estilo}`,
  ];
  if (focusGarment) {
    userLines.push(
      `- Prenda protagonista OBLIGATORIA (incluye su id "${focusGarment.id}" en TODOS los outfits): ${focusGarment.nombre} (${focusGarment.id})`
    );
  }
  if (notas) {
    userLines.push(`- Notas adicionales del usuario: ${notas}`);
  }
  userLines.push('', 'Inventario del armario (solo texto estructurado):', inventoryJson);
  const userPrompt = userLines.join('\n');

  let rawText;
  if (resolvedBackend === 'vertex_express') {
    const ai = new GoogleGenAI({
      vertexai: true,
      apiKey,
      httpOptions: { timeout: 120_000 },
    });
    const resp = await ai.models.generateContent({
      model: selectedModel,
      contents: [{ text: userPrompt }],
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseJsonSchema: OUTFIT_RECOMMENDATION_SCHEMA,
      },
    });
    rawText = resp?.text;
  } else {
    const ai = createClient(apiKey, selectedModel);
    const interaction = await ai.interactions.create({
      model: selectedModel,
      system_instruction: systemInstruction,
      input: userPrompt,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: OUTFIT_RECOMMENDATION_SCHEMA,
      },
    });
    rawText = interaction?.output_text;
  }

  if (!rawText) {
    throw new Error('Gemini no devolvió recomendaciones estructuradas de outfits.');
  }

  const parsed = parseJsonSafe(rawText);
  const sanitized = sanitizeOutfitRecommendations(parsed, garments, requestedCount);

  return {
    modelUsed: selectedModel,
    ...sanitized,
  };
}
