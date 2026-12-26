import sharp from 'sharp';

const COLOR_PALETTE = [
  { name: 'Negro carbón', rgb: [28, 28, 30], temp: 'neutro' },
  { name: 'Gris marengo', rgb: [68, 70, 74], temp: 'neutro' },
  { name: 'Gris piedra', rgb: [148, 146, 142], temp: 'neutro' },
  { name: 'Blanco roto', rgb: [236, 232, 224], temp: 'neutro' },
  { name: 'Arena beige', rgb: [204, 187, 162], temp: 'cálido' },
  { name: 'Camel tostado', rgb: [173, 129, 86], temp: 'cálido' },
  { name: 'Marrón chocolate', rgb: [92, 62, 44], temp: 'cálido' },
  { name: 'Terracota', rgb: [164, 79, 55], temp: 'cálido' },
  { name: 'Burdeos', rgb: [112, 40, 50], temp: 'cálido' },
  { name: 'Rojo ladrillo', rgb: [168, 52, 46], temp: 'cálido' },
  { name: 'Rosa empolvado', rgb: [204, 152, 150], temp: 'cálido' },
  { name: 'Mostaza', rgb: [186, 142, 56], temp: 'cálido' },
  { name: 'Crema marfil', rgb: [228, 217, 194], temp: 'cálido' },
  { name: 'Verde oliva', rgb: [104, 108, 84], temp: 'neutro' },
  { name: 'Verde salvia', rgb: [132, 150, 130], temp: 'frío' },
  { name: 'Verde botella', rgb: [42, 74, 58], temp: 'frío' },
  { name: 'Azul marino', rgb: [33, 43, 66], temp: 'frío' },
  { name: 'Azul índigo', rgb: [72, 102, 132], temp: 'frío' },
  { name: 'Azul celeste', rgb: [148, 178, 206], temp: 'frío' },
  { name: 'Azul petróleo', rgb: [46, 88, 102], temp: 'frío' },
  { name: 'Lavanda grisáceo', rgb: [138, 128, 158], temp: 'frío' },
];

function rgbToHex(r, g, b) {
  const toHex = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function rgbToSaturation(r, g, b) {
  const max = Math.max(r, g, b) / 255;
  const min = Math.min(r, g, b) / 255;
  const l = (max + min) / 2;
  if (max === min) return 0;
  const d = max - min;
  return l > 0.5 ? d / (2 - max - min) : d / (max + min);
}

function colorDist(a, b) {
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
}

function nearestColor(rgb) {
  let best = COLOR_PALETTE[0];
  let minD = Infinity;
  for (const entry of COLOR_PALETTE) {
    const d = colorDist(rgb, entry.rgb);
    if (d < minD) {
      minD = d;
      best = entry;
    }
  }
  return best;
}

async function extractPalette(imageBuffer) {
  const meta = await sharp(imageBuffer).metadata();
  const w = meta.width || 100;
  const h = meta.height || 100;
  const cropW = Math.max(10, Math.round(w * 0.6));
  const cropH = Math.max(10, Math.round(h * 0.6));
  const left = Math.round((w - cropW) / 2);
  const top = Math.round((h - cropH) / 2);

  const { data } = await sharp(imageBuffer)
    .rotate()
    .extract({ left, top, width: cropW, height: cropH })
    .resize(80, 80, { fit: 'cover' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const buckets = new Map();
  for (let i = 0; i < data.length; i += 3) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const qr = Math.round(r / 24) * 24;
    const qg = Math.round(g / 24) * 24;
    const qb = Math.round(b / 24) * 24;
    const key = `${qr},${qg},${qb}`;
    const entry = buckets.get(key) || { count: 0, rSum: 0, gSum: 0, bSum: 0 };
    entry.count += 1;
    entry.rSum += r;
    entry.gSum += g;
    entry.bSum += b;
    buckets.set(key, entry);
  }

  const sorted = [...buckets.values()]
    .sort((a, b) => b.count - a.count)
    .map((e) => {
      const rgb = [e.rSum / e.count, e.gSum / e.count, e.bSum / e.count];
      return { rgb, hex: rgbToHex(rgb[0], rgb[1], rgb[2]), count: e.count };
    });

  const primary = sorted[0] || { rgb: [158, 148, 134], hex: '#9E9486' };
  const primaryMatch = nearestColor(primary.rgb);
  const secondaryPicked = [];
  for (const cand of sorted.slice(1)) {
    if (colorDist(cand.rgb, primary.rgb) < 42) continue;
    if (secondaryPicked.some((p) => colorDist(cand.rgb, p.rgb) < 38)) continue;
    secondaryPicked.push(cand);
    if (secondaryPicked.length >= 2) break;
  }

  const satVal = rgbToSaturation(primary.rgb[0], primary.rgb[1], primary.rgb[2]);
  const saturacion = satVal < 0.22 ? 'baja' : satVal < 0.5 ? 'media' : 'alta';

  return {
    principal: primaryMatch.name,
    principal_hex: primary.hex,
    secundarios: secondaryPicked.map((s) => nearestColor(s.rgb).name),
    secundarios_hex: secondaryPicked.map((s) => s.hex),
    temperatura: primaryMatch.temp,
    saturacion,
  };
}

function inferMetadataFromFilename(filename = '') {
  const clean = filename.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  const lower = clean.toLowerCase();
  if (/pantal|jean|vaquer|chino|falda|short/.test(lower)) {
    return { categoria: 'parte_inferior', subtipo: 'Prenda inferior', defaultName: 'Pantalón' };
  }
  if (/vestid|mono|enteriz/.test(lower)) {
    return { categoria: 'vestido_enterizo', subtipo: 'Vestido o enterizo', defaultName: 'Vestido' };
  }
  if (/abrig|chaquet|blazer|cazador|gabardin|sobrecamis|parka/.test(lower)) {
    return { categoria: 'abrigo_chaqueta', subtipo: 'Prenda exterior', defaultName: 'Chaqueta' };
  }
  if (/zapat|bota|botin|sandali|mocasin|loafer/.test(lower)) {
    return { categoria: 'calzado', subtipo: 'Calzado', defaultName: 'Calzado' };
  }
  if (/bols|bufand|cintur|gorra|sombrer|pañuel|gafas/.test(lower)) {
    return { categoria: 'accesorio', subtipo: 'Accesorio', defaultName: 'Accesorio' };
  }
  return { categoria: 'parte_superior', subtipo: 'Prenda superior', defaultName: 'Prenda' };
}

export async function simulateGarmentProcessing({ imageBuffer, originalName = '', presentation = 'flatlay' }) {
  const palette = await extractPalette(imageBuffer);
  const meta = inferMetadataFromFilename(originalName);
  const prettyBase = originalName
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  const nombre =
    prettyBase && prettyBase.length >= 3 && !/^img|photo|dsc|pxl/i.test(prettyBase)
      ? `${prettyBase.charAt(0).toUpperCase()}${prettyBase.slice(1)}`
      : `${meta.defaultName} ${palette.principal.toLowerCase()}`;

  // Prepare crisp studio-framed card (900x1200) on warm stone #F1EDE6
  const innerBuffer = await sharp(imageBuffer)
    .rotate()
    .modulate({ brightness: 1.04, saturation: 1.02 })
    .sharpen({ sigma: 0.6 })
    .resize(740, 990, { fit: 'cover', position: 'center' })
    .jpeg({ quality: 90 })
    .toBuffer();

  const innerMeta = await sharp(innerBuffer).metadata();
  const iw = innerMeta.width || 740;
  const ih = innerMeta.height || 990;
  const left = Math.round((900 - iw) / 2);
  const top = Math.round((1200 - ih) / 2);

  // Subtle drop-shadow SVG behind the framed image
  const shadowSvg = Buffer.from(
    `<svg width="900" height="1200" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <filter id="s" x="-20%" y="-20%" width="140%" height="140%">
          <feDropShadow dx="0" dy="14" stdDeviation="18" flood-color="#1C1917" flood-opacity="0.12"/>
        </filter>
      </defs>
      <rect x="${left}" y="${top}" width="${iw}" height="${ih}" rx="12" fill="#FFFFFF" filter="url(#s)"/>
    </svg>`
  );

  const maskSvg = Buffer.from(
    `<svg width="${iw}" height="${ih}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${iw}" height="${ih}" rx="12" fill="#FFFFFF"/>
    </svg>`
  );

  const roundedInner = await sharp(innerBuffer)
    .ensureAlpha()
    .composite([{ input: maskSvg, blend: 'dest-in' }])
    .png()
    .toBuffer();

  const ironedBuffer = await sharp({
    create: {
      width: 900,
      height: 1200,
      channels: 4,
      background: { r: 241, g: 237, b: 230, alpha: 1 },
    },
  })
    .composite([
      { input: shadowSvg, top: 0, left: 0 },
      { input: roundedInner, top, left },
    ])
    .flatten({ background: { r: 241, g: 237, b: 230 } })
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();

  const analysis = {
    nombre,
    categoria: meta.categoria,
    subtipo: meta.subtipo,
    colores: palette,
    diseno: {
      estampado: 'Pendiente de confirmar con IA',
      corte: 'Regular (simulación local)',
      tejido_aparente: 'Por detectar con Gemini',
      detalles: ['Color extraído del recorte central en local', 'Usa "Re-planchar con IA" para detalle completo'],
    },
    estilo: ['Casual', 'Editable'],
    formalidad: 'casual_elegante',
    temporadas: ['primavera', 'otoño'],
    resumen_para_ia: `${nombre} en tono ${palette.principal.toLowerCase()} (${palette.principal_hex}), temperatura ${palette.temperatura} y saturación ${palette.saturacion}. Ficha generada en modo simulación local: completa el tejido y corte o reprocésala con Gemini IA para obtener un planchado de estudio y descripción de diseño completa.`,
    sugerencia_combinacion: `Combina este tono ${palette.principal.toLowerCase()} con neutros equilibrados (blanco roto, arena, azul marino o gris piedra).`,
  };

  return {
    ironedBuffer,
    analysis,
    modelUsed: 'simulacion-local',
    presentation,
  };
}
