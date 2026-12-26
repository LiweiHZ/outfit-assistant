---
name: wardrobe-ingest
description: >-
  Use this skill when the user wants to process, analyze, iron/clean up, or ingest
  new clothing photos placed in `inbox/` into `data/wardrobe.json` and `data/images/`
  locally without using `GEMINI_API_KEY` or external APIs.
---

# `wardrobe-ingest` — Ingesta local de prendas sin API key

Procesa tandas de fotos de prendas depositadas en `inbox/` utilizando exclusivamente las capacidades nativas del agente en Antigravity (visión + generación de imagen) y el script 100% offline [`scripts/ingest-garment.mjs`](../../../scripts/ingest-garment.mjs).

## Reglas estrictas (0 API key / 100% local)

- **PROHIBIDO** llamar a la API de Gemini (`generativelanguage.googleapis.com`, `aiplatform.googleapis.com`, `@google/genai`, `/api/garments/upload` en modo `ai` o `/api/garments/:id/regenerate`).
- **PROHIBIDO** leer, imprimir, solicitar o depender de `GEMINI_API_KEY` o `.env`.
- Todo el análisis visual se realiza con la visión nativa del agente (`read_file` sobre la imagen).
- Todo el planchado de estudio se realiza con la generación nativa de imágenes del agente (`invoke_subagent` con `TypeName: "image-generator"`, o `generate_image` con `ImagePaths` si está disponible en tu entorno).
- Toda la normalización (`sharp`), persistencia en `data/wardrobe.json` / `data/images/` y movimiento a `inbox/procesadas/` se hace mediante `scripts/ingest-garment.mjs`.

## Descubrimiento del lote

1. Lista las imágenes directamente dentro de `inbox/` (excluyendo `inbox/procesadas/`): extensiones `.jpg`, `.jpeg`, `.png`, `.webp`, `.heic`, `.heif`.
   ```powershell
   Get-ChildItem -Path "inbox" -File | Where-Object { $_.Extension -match '^\.(jpe?g|png|webp|heic|heif)$' } | Select-Object -ExpandProperty FullName
   ```
2. Si no hay imágenes en `inbox/`, indícalo claramente al usuario y termina.
3. Procesa entre **5 y 10 prendas por tanda** (por defecto hasta 10, o la cantidad que pida el usuario). Si hay más fotos pendientes, informa al final cuántas quedan para la siguiente tanda.
4. Modo de presentación por defecto: **`flatlay`**. Usa `folded` o `mannequin` solo si el usuario lo solicita explícitamente.

## Flujo paso a paso por cada prenda

Para cada fotografía de la tanda (puedes leer varias imágenes y lanzar las generaciones de imagen de una misma tanda en paralelo para ir más rápido):

### Paso 1 — Análisis visual nativo (ficha JSON)

1. Inspecciona la foto original usando `read_file` con `ImageOptions: { MediaResolution: "high" }`.
2. Ignora el fondo, objetos del entorno y arrugas temporales; analiza únicamente la prenda.
3. Construye el objeto JSON en español cumpliendo estrictamente `GARMENT_ANALYSIS_SCHEMA` (de [`lib/gemini.js`](../../../lib/gemini.js)):

```json
{
  "nombre": "Nombre breve y descriptivo en español (ej. Camisa de lino arena)",
  "categoria": "parte_superior",
  "subtipo": "Tipo concreto de prenda (ej. Camisa abotonada de manga larga)",
  "colores": {
    "principal": "Nombre del color principal en español",
    "principal_hex": "#RRGGBB",
    "secundarios": ["Color secundario 1"],
    "secundarios_hex": ["#RRGGBB"],
    "temperatura": "cálido",
    "saturacion": "baja"
  },
  "diseno": {
    "estampado": "Liso, rayas finas, cuadros, etc.",
    "corte": "Silueta y ajuste aparente",
    "tejido_aparente": "Material y textura visual",
    "detalles": ["Cuello", "Botones", "Bolsillos", "Bajo"]
  },
  "estilo": ["Minimalista", "Smart casual"],
  "formalidad": "casual_elegante",
  "temporadas": ["primavera", "verano", "otoño"],
  "resumen_para_ia": "Resumen compacto (2-3 frases en español) rico en atributos visuales y cromáticos para generar outfits.",
  "sugerencia_combinacion": "1 frase breve en español con recomendaciones cromáticas o de prendas para combinarla."
}
```

Valores permitidos para los campos enum:
- **`categoria`**: `parte_superior` | `parte_inferior` | `vestido_enterizo` | `abrigo_chaqueta` | `calzado` | `accesorio`
- **`colores.temperatura`**: `cálido` | `frío` | `neutro`
- **`colores.saturacion`**: `baja` | `media` | `alta`
- **`formalidad`**: `informal` | `casual_elegante` | `smart_casual` | `formal` | `deportivo`
- **`temporadas`** (array no vacío): `primavera`, `verano`, `otoño`, `invierno`
- **`colores.principal_hex`** y cada entrada de **`colores.secundarios_hex`**: formato hexadecimal exacto `#RRGGBB`.

4. Guarda el JSON de cada prenda en un archivo temporal UTF-8 (por ejemplo dentro del directorio scratch de la conversación o `inbox/_analysis_<n>.json`) para evitar corrupción de comillas y tildes en PowerShell.

### Paso 2 — Imagen planchada de estudio nativa (`3:4`, fondo `#F1EDE6`)

Genera una nueva fotografía profesional de catálogo usando la **foto original como referencia visual obligatoria**:
- Si dispones de la herramienta `generate_image`, pásale `ImagePaths: ["<ruta_absoluta_original>"]` y relación de aspecto `3:4`.
- Si delegas en el subagente `image-generator` (`invoke_subagent` con `TypeName: "image-generator"`), incluye en el `Prompt` la ruta absoluta exacta de la foto original como referencia visual, pide explícitamente relación de aspecto **`3:4`** y exige que devuelva la ruta absoluta del archivo generado.

Aplica las reglas editoriales exactas de `buildIronPrompt` (`lib/gemini.js`):

- **Base común obligatoria:**
  > Reproduce exactamente la misma prenda de la fotografía adjunta, transformándola en una fotografía profesional de catálogo de moda. La prenda debe aparecer recién planchada y vaporizada, completamente libre de arrugas y pliegues desordenados. [INSTRUCCIÓN DE PRESENTACIÓN]. Sitúala centrada con margen generoso sobre un fondo liso y continuo color piedra cálido (`#F1EDE6`). Usa iluminación suave y difusa de estudio con una sombra de contacto muy sutil. Elimina por completo cualquier fondo, cama, silla, suelo o desorden original. Conserva con absoluta fidelidad el color exacto, el estampado, la textura del tejido, el corte, los botones, los bolsillos y las costuras originales. No añadas perchas, etiquetas inventadas, logotipos nuevos, manos, personas ni marcas de agua. Relación de aspecto `3:4`.

- **Instrucción según `presentation`:**
  - `flatlay` *(por defecto)*: Preséntala completamente estirada, simétrica y ordenada en plano cenital de estudio (flat-lay vista desde arriba), con mangas o perneras alineadas de forma limpia y botones o cremalleras cerrados.
  - `folded`: Preséntala perfectamente planchada y doblada con precisión geométrica estilo boutique minimalista, vista frontal ligeramente cenital, mostrando el cuello o detalle principal centrado.
  - `mannequin`: Preséntala perfectamente planchada y estructurada con efecto maniquí invisible de catálogo e-commerce (ghost mannequin), vista frontal centrada y simétrica, conservando la caída natural de la prenda.

### Paso 3 — Ingesta offline en `data/`

Ejecuta el script offline (sin tocar `GEMINI_API_KEY`) para normalizar ambas imágenes con `sharp`, validar/sanear el JSON, registrar la prenda con `sourceMode: "local-skill"` en `data/wardrobe.json` y mover el original a `inbox/procesadas/`:

```powershell
node scripts/ingest-garment.mjs --original "<ruta_original>" --ironed "<ruta_imagen_planchada>" --analysis-file "<ruta_json_temporal>" --presentation <flatlay|folded|mannequin>
```

Verifica que:
1. El comando termina con código de salida `0`.
2. La salida JSON contiene `"ok": true` y `"sourceMode": "local-skill"`.
3. Elimina el archivo JSON temporal una vez ingerida la prenda.

Si el script falla por validación, corrige el JSON temporal y vuelve a ejecutarlo (no se habrá modificado `data/` ni movido el original).

## Resumen final al usuario

Al terminar la tanda, presenta:
1. Una tabla resumen en español con cada prenda añadida:
   `ID | Nombre | Categoría | Color principal (HEX) | Presentación | Original movido a`
2. Si hubo algún error con alguna foto, detállalo sin detener el resto del lote.
3. Cuántas imágenes quedan pendientes en `inbox/` para la siguiente tanda (si las hay).
4. Recordatorio breve de que puede revisar las fotos (comparador antes/después) y fichas editables en la app local (`npm start` → `http://localhost:3000`).
