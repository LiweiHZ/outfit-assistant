/**
 * Pre-analyzed Spanish wardrobe demo items pairing casual "before" photos
 * with freshly ironed studio flat-lays generated ahead of time.
 */
export function createDemoGarments() {
  const now = new Date().toISOString();
  return [
    {
      id: 'demo-camisa-lino',
      nombre: 'Camisa de lino arena',
      categoria: 'parte_superior',
      subtipo: 'Camisa de manga larga abotonada',
      colores: {
        principal: 'Arena beige',
        principal_hex: '#CFC1AE',
        secundarios: ['Nácar claro', 'Piedra suave'],
        secundarios_hex: ['#EFEBE2', '#B7A792'],
        temperatura: 'cálido',
        saturacion: 'baja',
      },
      diseno: {
        estampado: 'Liso con textura natural flameada',
        corte: 'Corte relajado (relaxed fit)',
        tejido_aparente: 'Lino lavado ligero',
        detalles: [
          'Cuello clásico camillero',
          'Botones frontales de nácar natural',
          'Puños redondeados abotonados',
          'Bajo curvo',
        ],
      },
      estilo: ['Minimalista', 'Mediterráneo', 'Smart casual'],
      formalidad: 'casual_elegante',
      temporadas: ['primavera', 'verano', 'otoño'],
      resumen_para_ia:
        'Camisa de manga larga en lino arena beige (#CFC1AE), tono neutro cálido de baja saturación y textura flameada natural. Corte relajado con cuello clásico, botones de nácar y bajo curvo. Funciona como pieza base luminosa y transpirable para capas ligeras o looks monocromáticos cálidos.',
      sugerencia_combinacion:
        'Combina especialmente bien con chinos verde oliva, pantalón vaquero índigo o sastrería cruda y calzado de ante camel o cuero marrón.',
      presentation: 'flatlay',
      sourceMode: 'demo',
      imageModel: 'demo-studio',
      originalUrl: '/demo/demo_camisa_orig.jpg',
      ironedUrl: '/demo/demo_camisa_ironed.jpg',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'demo-jersey-merino',
      nombre: 'Jersey acanalado azul marino',
      categoria: 'parte_superior',
      subtipo: 'Jersey de punto de cuello redondo',
      colores: {
        principal: 'Azul marino profundo',
        principal_hex: '#20293F',
        secundarios: ['Índigo oscuro'],
        secundarios_hex: ['#323E59'],
        temperatura: 'frío',
        saturacion: 'baja',
      },
      diseno: {
        estampado: 'Liso con canalé vertical grueso',
        corte: 'Corte regular estructurado',
        tejido_aparente: 'Lana merino de punto inglés acanalado',
        detalles: [
          'Cuello redondo acanalado grueso',
          'Sisas marcadas tipo raglán suave',
          'Puños y bajo elásticos en rib',
        ],
      },
      estilo: ['Clásico', 'Atemporal', 'Nórdico'],
      formalidad: 'smart_casual',
      temporadas: ['otoño', 'invierno', 'primavera'],
      resumen_para_ia:
        'Jersey de punto acanalado en lana merino azul marino profundo (#20293F), neutro frío de baja saturación con textura vertical marcada. Corte regular con cuello redondo grueso, puños y bajo en rib. Aporta volumen visual y contraste sobrio sobre camisas claras o pantalones terrosos.',
      sugerencia_combinacion:
        'Ideal sobre la camisa de lino arena o solo con pantalones chinos verde oliva, lana gris marengo o vaqueros claros.',
      presentation: 'flatlay',
      sourceMode: 'demo',
      imageModel: 'demo-studio',
      originalUrl: '/demo/demo_jersey_orig.jpg',
      ironedUrl: '/demo/demo_jersey_ironed.jpg',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'demo-pantalon-chino',
      nombre: 'Pantalón chino verde oliva',
      categoria: 'parte_inferior',
      subtipo: 'Pantalón chino de sarga',
      colores: {
        principal: 'Verde oliva apagado',
        principal_hex: '#696C58',
        secundarios: ['Musgo grisáceo'],
        secundarios_hex: ['#535645'],
        temperatura: 'neutro',
        saturacion: 'baja',
      },
      diseno: {
        estampado: 'Liso mate con ligero lavado',
        corte: 'Corte recto ligeramente entallado (straight taper)',
        tejido_aparente: 'Sarga de algodón de peso medio (twill)',
        detalles: [
          'Cinturilla con trabillas',
          'Botón oscuro a tono y cremallera oculta',
          'Bolsillos laterales inclinados',
          'Costuras reforzadas a doble pespunte',
        ],
      },
      estilo: ['Utilitario', 'Casual cuidado', 'Urbano'],
      formalidad: 'casual_elegante',
      temporadas: ['primavera', 'verano', 'otoño', 'invierno'],
      resumen_para_ia:
        'Pantalón chino en sarga de algodón verde oliva apagado (#696C58), neutro terroso de saturación baja y acabado mate. Corte recto ligeramente estrechado con trabillas, botón a tono y bolsillos franceses laterales. Sirve como ancla cromática versátil para la mayoría de partes superiores neutras.',
      sugerencia_combinacion:
        'Equilibra muy bien tonos arena, crudo, blanco roto, azul marino e índigo lavado; remata con zapatillas limpias o botines marrones.',
      presentation: 'flatlay',
      sourceMode: 'demo',
      imageModel: 'demo-studio',
      originalUrl: '/demo/demo_pantalon_orig.jpg',
      ironedUrl: '/demo/demo_pantalon_ironed.jpg',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'demo-chaqueta-denim',
      nombre: 'Sobrecamisa vaquera índigo',
      categoria: 'abrigo_chaqueta',
      subtipo: 'Sobrecamisa / chaqueta ligera denim',
      colores: {
        principal: 'Azul índigo lavado medio',
        principal_hex: '#466482',
        secundarios: ['Marrón carey', 'Azul pálido desgastado'],
        secundarios_hex: ['#7A5A3E', '#7490AA'],
        temperatura: 'frío',
        saturacion: 'media',
      },
      diseno: {
        estampado: 'Liso con desgaste sutil en costuras y mangas',
        corte: 'Corte recto ligeramente holgado (overshirt)',
        tejido_aparente: 'Denim de algodón grueso lavado medio',
        detalles: [
          'Dos bolsillos frontales en el pecho con solapa abotonada',
          'Botones efecto carey en tono ámbar oscuro',
          'Cuello estructurado tipo camisa',
          'Costuras a contraste en hilo ocre apagado',
        ],
      },
      estilo: ['Workwear', 'Casual urbano', 'Capas'],
      formalidad: 'informal',
      temporadas: ['primavera', 'otoño', 'invierno'],
      resumen_para_ia:
        'Sobrecamisa vaquera en denim grueso azul índigo lavado medio (#466482), tono frío de saturación media con botones carey y desgaste natural en costuras. Corte recto holgado con dos bolsillos de solapa en el pecho. Actúa como tercera capa estructurada para estilismos casuales o de entretiempo.',
      sugerencia_combinacion:
        'Ideal abierta sobre camiseta blanca o camisa arena beige, combinada con chinos verde oliva o pantalón gris oscuro.',
      presentation: 'flatlay',
      sourceMode: 'demo',
      imageModel: 'demo-studio',
      originalUrl: '/demo/demo_chaqueta_orig.jpg',
      ironedUrl: '/demo/demo_chaqueta_ironed.jpg',
      isDemo: true,
      createdAt: now,
      updatedAt: now,
    },
  ];
}
