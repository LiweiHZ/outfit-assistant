import { CATEGORY_SHORT_LABELS, FORMALITY_LABELS } from './ui-helpers.js';

const PRESET_INSTRUCTIONS = {
  catalog:
    'Actúa como estilista personal. Aquí tienes el catálogo estructurado de mi armario. Guárdalo como referencia para responder a mis próximas peticiones de outfits respetando siempre los colores reales (códigos HEX), tejidos, cortes y grado de formalidad.',
  weekly5:
    'Actúa como estilista personal. Con EXCLUSIVAMENTE las prendas de este inventario, propón **5 outfits completos de lunes a viernes** (variando combinaciones, capas y equilibrio cromático). Para cada día indica: prendas por ID y nombre, paleta de colores, por qué funcionan juntas y un pequeño consejo de estilismo.',
  office:
    'Actúa como estilista personal. Con las prendas disponibles en mi armario, crea **3 propuestas smart-casual para oficina o reunión informal**. Explica el contraste cromático, la textura y qué calzado o abrigo añadir si falta en la lista.',
  travel:
    'Actúa como estilista de armario cápsula. Con las prendas de este listado, diseña una **maleta ligera para un viaje de 3 días** (indicando qué prendas llevar y cómo combinarlas en al menos 4 looks distintos reutilizando piezas).',
  focus:
    'Actúa como estilista personal. Toma como pieza protagonista la prenda indicada a continuación y propón **3 outfits equilibrados** combinándola con el resto del armario.',
};

export function buildClientMarkdown(garments, { preset = 'weekly5', focusGarmentId = '' } = {}) {
  const intro = PRESET_INSTRUCTIONS[preset] || PRESET_INSTRUCTIONS.weekly5;
  const focusItem = focusGarmentId ? garments.find((g) => g.id === focusGarmentId) : null;

  const lines = ['# Mi Armario Digital — Inventario para Generador de Outfits', '', intro];

  if (preset === 'focus' && focusItem) {
    lines.push('', `> **Prenda protagonista:** ${focusItem.nombre} (\`${focusItem.id}\`)`);
  }

  lines.push(
    '',
    `**Total de prendas:** ${garments.length}  `,
    `**Fecha de exportación:** ${new Date().toLocaleDateString('es-ES')}`,
    '',
    '---',
    '',
    '## Listado de prendas',
    ''
  );

  if (garments.length === 0) {
    lines.push('_No hay prendas seleccionadas en esta exportación._');
    return lines.join('\n');
  }

  const blocks = garments.map((g, idx) => {
    const c = g.colores || {};
    const d = g.diseno || {};
    const secParts = (c.secundarios || []).map((name, i) => {
      const hex = c.secundarios_hex?.[i];
      return hex ? `${name} (${hex})` : name;
    });
    const secLine = secParts.length ? ` · Secundarios: ${secParts.join(', ')}` : '';
    const detalles = Array.isArray(d.detalles) && d.detalles.length ? d.detalles.join('; ') : '—';
    const estilos = Array.isArray(g.estilo) && g.estilo.length ? g.estilo.join(', ') : '—';
    const temps = Array.isArray(g.temporadas) && g.temporadas.length ? g.temporadas.join(', ') : '—';

    return [
      `### ${idx + 1}. ${g.nombre} (\`${g.id}\`)`,
      `- **Categoría:** ${CATEGORY_SHORT_LABELS[g.categoria] || g.categoria} — ${g.subtipo || ''}`,
      `- **Color principal:** ${c.principal || '—'} (${c.principal_hex || '—'}) · Temperatura: ${c.temperatura || '—'} · Saturación: ${c.saturacion || '—'}${secLine}`,
      `- **Diseño:** Estampado: ${d.estampado || '—'} · Corte: ${d.corte || '—'} · Tejido aparente: ${d.tejido_aparente || '—'}`,
      `- **Detalles:** ${detalles}`,
      `- **Estilo y uso:** ${estilos} · Formalidad: ${FORMALITY_LABELS[g.formalidad] || g.formalidad} · Temporadas: ${temps}`,
      `- **Resumen para IA:** ${g.resumen_para_ia || '—'}`,
      g.sugerencia_combinacion ? `- **Nota cromática:** ${g.sugerencia_combinacion}` : null,
    ]
      .filter(Boolean)
      .join('\n');
  });

  return `${lines.join('\n')}${blocks.join('\n\n')}\n`;
}

export function buildClientJson(garments) {
  return JSON.stringify(
    {
      version: '1.0',
      generated_at: new Date().toISOString(),
      total_prendas: garments.length,
      prendas: garments.map((g) => ({
        id: g.id,
        nombre: g.nombre,
        categoria: g.categoria,
        subtipo: g.subtipo,
        colores: g.colores,
        diseno: g.diseno,
        estilo: g.estilo,
        formalidad: g.formalidad,
        temporadas: g.temporadas,
        resumen_para_ia: g.resumen_para_ia,
        sugerencia_combinacion: g.sugerencia_combinacion,
        origen_analisis: g.sourceMode,
      })),
    },
    null,
    2
  );
}
