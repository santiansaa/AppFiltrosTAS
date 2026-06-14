# Filtro ATS — Analizador de CV con Gemini

Página web que analiza un currículum (PDF, DOCX o TXT) contra los requisitos de un puesto
y genera recomendaciones para superar los filtros automáticos (ATS). La API key de Gemini
vive en el backend (`/api/analyze`) y **nunca** llega al navegador.

## Estructura

```
filtro-ats/
├── api/
│   └── analyze.js      # Función serverless: guarda la key y llama a Gemini
├── public/
│   └── index.html      # La interfaz (extrae el texto del CV en el navegador)
├── package.json
├── .env.example        # Plantilla de variables (sin valores reales)
└── .gitignore
```

## Variable de entorno (obligatoria)

| Nombre            | Valor                                  |
|-------------------|----------------------------------------|
| `GEMINI_API_KEY`  | Tu clave de Google Gemini (formato `AIza…`) |

> Si tu credencial NO empieza con `AIza`, el backend la intentará usar como token OAuth
> (`Authorization: Bearer`). Los tokens OAuth expiran (~1 h); para algo estable, generá una
> API key en https://aistudio.google.com/apikey

## Desplegar en Vercel (2 minutos)

### Opción A — desde la web (sin instalar nada)
1. Entrá a https://vercel.com/new
2. Subí esta carpeta (o conectá un repo de GitHub que la contenga).
   Framework Preset: **Other**. No hace falta build command.
3. En **Environment Variables** agregá `GEMINI_API_KEY` con tu clave.
4. **Deploy**. Vercel te da una URL `https://<tu-proyecto>.vercel.app`.

### Opción B — desde la terminal (CLI)
```bash
npm i -g vercel
cd filtro-ats
vercel            # seguí los pasos; crea el proyecto
vercel env add GEMINI_API_KEY    # pegá tu clave cuando lo pida
vercel --prod     # despliegue a producción
```

## Probar en local
```bash
npm i -g vercel
vercel dev        # levanta frontend + /api en http://localhost:3000
```
(Necesitás el `.env` con `GEMINI_API_KEY` o cargarla con `vercel env`.)

## Notas de seguridad
- La key está en variable de entorno del servidor; no se versiona (`.gitignore` incluye `.env`).
- El endpoint valida inputs y aplica un rate limit básico (15 req/min por IP).
  Para tráfico real, respaldá el límite en Upstash/Redis.
- Si la credencial estuvo expuesta antes, **regenerala** en Google AI Studio.
