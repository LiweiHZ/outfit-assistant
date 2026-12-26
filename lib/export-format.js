const CATEGORY_LABELS = {
  parte_superior: 'Parte superior',
  parte_inferior: 'Parte inferior',
  vestido_enterizo: 'Vestido / Enterizo',
  abrigo_chaqueta: 'Abrigo / Chaqueta',
  calzado: 'Calzado',
  accesorio: 'Accesorio',
};

const FORMALITY_LABELS = {
  informal: 'Informal',
  casual_elegante: 'Casual elegante',
  smart_casual: 'Smart casual',
  formal: 'Formal',
  deportivo: 'Deportivo',
};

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

export function formatGarmentMarkdown(garment, index) {
  const num = index !== undefined ? `${index + 1}. ` : '';
  const cat = CATEGORY_LABELS[garment.categoria] || garment.categoria;
  const form = FORMALITY_LABELS[garment.formalidad] || garment.formalidad;
  const c = garment.colores || {};
  const d = garment.diseno || {};
  const secParts = (c.secundarios || []).map((name, i) => {
    const hex = c.secundarios_hex?.[i];
    return hex ? `${name} (${hex})` : name;
  });
  const secLine = secParts.length ? ` · Secundarios: ${secParts.join(', ')}` : '';
  const detalles = Array.isArray(d.detalles) && d.detalles.length ? d.detalles.join('; ') : '—';
  const estilos = Array.isArray(garment.estilo) && garment.estilo.length ? garment.estilo.join(', ') : '—';
  const temps = Array.isArray(garment.temporadas) && garment.temporadas.length ? garment.temporadas.join(', ') : '—';

  return [
    `### ${num}${garment.nombre} (\`${garment.id}\`)`,
    `- **Categoría:** ${cat} — ${garment.subtipo || ''}`,
    `- **Color principal:** ${c.principal || '—'} (${c.principal_hex || '—'}) · Temperatura: ${c.temperatura || '—'} · Saturación: ${c.saturacion || '—'}${secLine}`,
    `- **Diseño:** Estampado: ${d.estampado || '—'} · Corte: ${d.corte || '—'} · Tejido aparente: ${d.tejido_aparente || '—'}`,
    `- **Detalles:** ${detalles}`,
    `- **Estilo y uso:** ${estilos} · Formalidad: ${form} · Temporadas: ${temps}`,
    `- **Resumen para IA:** ${garment.resumen_para_ia || '—'}`,
    garment.sugerencia_combinacion ? `- **Nota cromática:** ${garment.sugerencia_combinacion}` : null,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildMarkdownExport(garments, { preset = 'weekly5', focusGarmentId = '' } = {}) {
  const intro = PRESET_INSTRUCTIONS[preset] || PRESET_INSTRUCTIONS.weekly5;
  const focusItem = focusGarmentId ? garments.find((g) => g.id === focusGarmentId) : null;

  const headerLines = [
    '# Mi Armario Digital — Inventario para Generador de Outfits',
    '',
    intro,
  ];

  if (preset === 'focus' && focusItem) {
    headerLines.push('', `> **Prenda protagonista:** ${focusItem.nombre} (\`${focusItem.id}\`)`);
  }

  headerLines.push(
    '',
    `**Total de prendas:** ${garments.length}  `,
    `**Fecha de exportación:** ${new Date().toLocaleDateString('es-ES')}`,
    '',
    '---',
    '',
    '## Listado de prendas',
    '',
  );

  const body =
    garments.length > 0
      ? garments.map((g, idx) => formatGarmentMarkdown(g, idx)).join('\n\n')
      : '_No hay prendas seleccionadas en esta exportación._';

  return `${headerLines.join('\n')}${body}\n`;
}

export function buildJsonExport(garments) {
  return {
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
  };
}
