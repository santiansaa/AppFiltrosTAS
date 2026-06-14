// api/analyze.js — Función serverless (Vercel, runtime Node).
// La API key vive SOLO acá, en process.env. Nunca llega al navegador.

// ---- Rate limiting simple en memoria (por instancia "caliente").
// Para producción seria, respaldarlo en Upstash/Redis. Para uso personal alcanza.
const WINDOW_MS = 60 * 1000;
const MAX_REQ = 15;
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  arr.push(now);
  hits.set(ip, arr);
  return arr.length > MAX_REQ;
}

const ALLOWED_MODELS = new Set([
  "gemini-2.0-flash",
  "gemini-2.5-flash",
  "gemini-2.5-pro",
  "gemini-1.5-flash",
  "gemini-1.5-pro",
]);

function buildPrompt(jobTitle, jobDesc, cv) {
  return `Actuá como un especialista en reclutamiento técnico y en sistemas ATS (Applicant Tracking Systems).
Analizá el siguiente currículum frente al puesto indicado y devolvé observaciones accionables para que el CV supere los filtros automáticos y llegue a un reclutador humano.

PUESTO OBJETIVO: ${jobTitle}

REQUISITOS / DESCRIPCIÓN DEL PUESTO:
${jobDesc || "(No se proporcionó descripción. Inferí los requisitos típicos del puesto objetivo según estándares del mercado.)"}

CURRÍCULUM DEL CANDIDATO (texto extraído):
"""
${cv}
"""

Respondé EXCLUSIVAMENTE con un objeto JSON válido, sin texto antes ni después, sin markdown ni backticks, con esta estructura exacta:
{
  "puntuacion_ats": <entero 0-100, qué tan probable es que supere el filtro>,
  "veredicto": "<frase breve>",
  "resumen": "<2 a 3 oraciones explicando el diagnóstico general>",
  "palabras_clave": {
    "encontradas": ["<términos relevantes del puesto presentes en el CV>"],
    "faltantes": ["<términos/competencias que el puesto pide y NO aparecen>"]
  },
  "problemas_formato": [
    { "problema": "<problema de formato/parseo para el ATS>", "gravedad": "alta|media|baja", "recomendacion": "<cómo corregirlo>" }
  ],
  "observaciones_secciones": [
    { "seccion": "<ej.: Experiencia, Educación, Habilidades, Encabezado>", "observacion": "<observación concreta>" }
  ],
  "recomendaciones": ["<recomendaciones priorizadas, de mayor a menor impacto>"],
  "resumen_profesional_sugerido": "<un párrafo de perfil/summary optimizado para ATS y para este puesto>"
}
Todo el contenido textual debe estar en español. Sé específico y concreto; evitá consejos genéricos.`;
}

function parseJson(text) {
  if (!text) return null;
  let t = String(text).trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  try { return JSON.parse(t); } catch (_) {}
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a !== -1 && b !== -1 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (_) {} }
  return null;
}

module.exports = async (req, res) => {
  if (req.method !== "POST") {
    res.status(405).json({ error: "Método no permitido." });
    return;
  }

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "anon";
  if (rateLimited(ip)) {
    res.status(429).json({ error: "Demasiadas solicitudes. Esperá un minuto." });
    return;
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    res.status(500).json({ error: "El servidor no tiene configurada GEMINI_API_KEY." });
    return;
  }

  // Body (Vercel lo parsea, pero por las dudas contemplamos string)
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (_) { body = {}; } }
  body = body || {};

  // ---- Validación de inputs (no confiar en el cliente)
  const cvText = typeof body.cvText === "string" ? body.cvText : "";
  const jobTitle = typeof body.jobTitle === "string" ? body.jobTitle.trim() : "";
  const jobDesc = typeof body.jobDesc === "string" ? body.jobDesc.trim() : "";
  let model = typeof body.model === "string" ? body.model : "gemini-2.0-flash";
  if (!ALLOWED_MODELS.has(model)) model = "gemini-2.0-flash";

  if (cvText.length < 40) { res.status(400).json({ error: "El texto del CV es insuficiente." }); return; }
  if (cvText.length > 60000) { res.status(400).json({ error: "El CV es demasiado largo." }); return; }
  if (!jobTitle) { res.status(400).json({ error: "Indicá el puesto al que aspirás." }); return; }
  if (jobTitle.length > 200) { res.status(400).json({ error: "El puesto es demasiado largo." }); return; }
  if (jobDesc.length > 8000) { res.status(400).json({ error: "La descripción es demasiado larga." }); return; }

  const prompt = buildPrompt(jobTitle, jobDesc, cvText.slice(0, 18000));
  const payload = {
    contents: [{ parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.3, responseMimeType: "application/json" },
  };

  // Auth flexible: claves "AIza..." van como API key; cualquier otra cosa
  // (p. ej. un token OAuth) se intenta como Bearer token.
  const isApiKey = /^AIza/.test(key);
  const base = "https://generativelanguage.googleapis.com/v1beta/models/" +
               encodeURIComponent(model) + ":generateContent";
  const url = isApiKey ? base + "?key=" + encodeURIComponent(key) : base;
  const headers = { "Content-Type": "application/json" };
  if (!isApiKey) headers["Authorization"] = "Bearer " + key;

  try {
    const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload) });
    const text = await r.text();

    if (!r.ok) {
      let msg = "Error " + r.status + " de la API de Gemini.";
      try { msg = JSON.parse(text)?.error?.message || msg; } catch (_) {}
      res.status(r.status === 429 ? 429 : 502).json({ error: msg });
      return;
    }

    let data; try { data = JSON.parse(text); } catch (_) { data = {}; }
    const raw = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    const parsed = parseJson(raw);
    if (!parsed) { res.status(502).json({ error: "La IA devolvió una respuesta no interpretable. Probá de nuevo." }); return; }

    res.status(200).json(parsed);
  } catch (e) {
    res.status(500).json({ error: "No se pudo contactar a la API de Gemini: " + (e.message || e) });
  }
};
