# Atelier · Mi Armario (`outfit-assistant`)

Aplicación web local de navegador para catalogar todas las prendas de tu armario: a partir de una foto casual, genera una **nueva imagen planchada y ordenada** sobre fondo neutro de estudio y extrae una **ficha estructurada de color y diseño** lista para pegar en otra IA y generar propuestas de outfits.

## Funcionalidades principales

- **Subida múltiple y planchado con Gemini IA**: Arrastra o selecciona hasta 12 fotos a la vez y elige el acabado de estudio: **En plano (flat-lay)**, **Doblada** o **Maniquí invisible**.
  - Modelos de imagen disponibles: `gemini-nano-banana-2.1` (recomendado), `gemini-3.1-flash-lite-image` (rápido) y `gemini-nano-banana-3` (alta precisión · nivel de pago).
  - Análisis estructurado de color (`HEX`, temperatura, saturación), estampado, corte, tejido, detalles, estilo, formalidad y estaciones con `gemini-helium` (o respaldo automático a `gemini-3.8-flash` / `gemini-3-flash-preview` en Vertex AI Express Mode).
- **Detección automática de claves `AQ.` y `AIza…`**: Compatible tanto con **Google AI Studio** (`generativelanguage.googleapis.com`) como con **Vertex AI / Gemini Platform en modo Express** (`aiplatform.googleapis.com`), con botón **Probar clave** en la app.
- **Modo simulación local y 4 prendas de ejemplo**: Funciona sin API Key para probar todo el flujo (encuadre neutro + extracción real de paleta de color por cuantización RGB) e incluye 4 pares *Original / Planchada* precargados en `public/demo/`.
- **Comparador antes/después y edición manual**: Ficha modal con deslizador interactivo (`Original ↔ Planchada`), descarga de la imagen planchada, edición de campos y botón para volver a planchar y analizar con IA.
- **Exportación para IAs de outfits**: Genera y copia en un clic (o descarga en `.md` / `.json`) tu inventario completo, filtrado o seleccionado con 5 plantillas de prompt (*5 outfits semanales*, *oficina smart-casual*, *maleta cápsula de 3 días*, *prenda protagonista* o *solo inventario*).

## Puesta en marcha en local

**Requisitos:** Node.js `>= 20`

1. Instala las dependencias:

   ```bash
   npm install
   ```

2. Crea tu archivo `.env` a partir de `.env.example` (opcional si prefieres introducir la clave dentro de la app o usar el modo simulación local):

   ```bash
   cp .env.example .env
   ```

   Edita `.env` y añade tu clave en `GEMINI_API_KEY` (admite claves nuevas `AQ.` de Google AI Studio o Vertex AI Express Mode y claves clásicas `AIza…`).

3. Arranca el servidor local:

   ```bash
   npm start
   ```

4. Abre `http://localhost:3000` en tu navegador.

## Persistencia local y privacidad

- Tus prendas y fotografías subidas se almacenan únicamente en disco dentro de `data/wardrobe.json` y `data/images/` (ambas rutas están excluidas en `.gitignore`).
- Nunca se suben claves ni datos personales al repositorio: `.env`, `data/` y `node_modules/` quedan ignorados por Git.
