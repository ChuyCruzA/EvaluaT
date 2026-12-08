import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, Type } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

type InstrumentKind = 'rubric' | 'rating_scale' | 'checklist';

interface GenerateInstrumentBody {
  instrumentType?: InstrumentKind;
  topic?: string;
  subject?: string;
  gradeLevel?: string;
  learningObjective?: string;
  criteriaCount?: number;
  levelsCount?: number;
  scaleStyle?: string;
  extraContext?: string;
}

interface RawAiInstrument {
  title: string;
  instructions: string;
  levels: Array<{
    label: string;
    points: number;
    description: string;
  }>;
  criteria: Array<{
    title: string;
    description: string;
    weight: number;
    descriptors: Array<{
      levelIndex: number;
      text: string;
    }>;
  }>;
}

interface AnalyzeResultsBody {
  sessionTitle?: string;
  instrumentTitle?: string;
  instrumentType?: InstrumentKind;
  totalStudents?: number;
  evaluatedStudents?: number;
  averagePercentage?: number;
  selfAverage?: number | null;
  peerAverage?: number | null;
  teacherAverage?: number | null;
  criteriaBreakdown?: Array<{
    title: string;
    averagePct: number;
  }>;
  sampleComments?: string[];
}

function buildDefaultLevels(type: InstrumentKind, levelsCount: number, scaleStyle?: string) {
  if (type === 'checklist') {
    return [
      { id: 'lvl_1', label: 'Sí cumple', points: 1, description: 'Presenta la evidencia solicitada de forma completa.' },
      { id: 'lvl_2', label: 'No cumple', points: 0, description: 'No presenta la evidencia solicitada o está ausente.' },
    ];
  }

  if (type === 'rating_scale') {
    if (scaleStyle === 'frequency') {
      return [
        { id: 'lvl_1', label: 'Siempre', points: 4, description: 'Manifiesta el rasgo de forma constante.' },
        { id: 'lvl_2', label: 'Casi siempre', points: 3, description: 'Manifiesta el rasgo en la mayoría de ocasiones.' },
        { id: 'lvl_3', label: 'A veces', points: 2, description: 'Manifiesta el rasgo de manera intermitente.' },
        { id: 'lvl_4', label: 'Nunca', points: 1, description: 'No manifiesta el rasgo observado.' },
      ];
    }
    if (levelsCount === 5) {
      return [
        { id: 'lvl_1', label: 'Excelente', points: 5, description: 'Desempeño sobresaliente.' },
        { id: 'lvl_2', label: 'Muy bien', points: 4, description: 'Desempeño alto y consistente.' },
        { id: 'lvl_3', label: 'Bien', points: 3, description: 'Desempeño satisfactorio.' },
        { id: 'lvl_4', label: 'Suficiente', points: 2, description: 'Desempeño básico con áreas por fortalecer.' },
        { id: 'lvl_5', label: 'Requiere apoyo', points: 1, description: 'Requiere acompañamiento.' },
      ];
    }
    return [
      { id: 'lvl_1', label: 'Sobresaliente', points: 4, description: 'Supera lo esperado en el indicador.' },
      { id: 'lvl_2', label: 'Satisfactorio', points: 3, description: 'Cumple adecuadamente con el indicador.' },
      { id: 'lvl_3', label: 'En proceso', points: 2, description: 'Muestra avance parcial en el indicador.' },
      { id: 'lvl_4', label: 'Inicial', points: 1, description: 'Requiere mayor guía y práctica.' },
    ];
  }

  if (levelsCount === 3) {
    return [
      { id: 'lvl_1', label: 'Logrado', points: 3, description: 'Cumple con total dominio.' },
      { id: 'lvl_2', label: 'En desarrollo', points: 2, description: 'Cumple parcialmente.' },
      { id: 'lvl_3', label: 'Inicial', points: 1, description: 'Presenta dificultades significativas.' },
    ];
  }

  return [
    { id: 'lvl_1', label: 'Destacado', points: 4, description: 'Dominio profundo y autónomo del criterio.' },
    { id: 'lvl_2', label: 'Competente', points: 3, description: 'Cumple de forma sólida con lo esperado.' },
    { id: 'lvl_3', label: 'En proceso', points: 2, description: 'Cumplimiento parcial con omisiones menores.' },
    { id: 'lvl_4', label: 'Requiere apoyo', points: 1, description: 'Evidencia insuficiente respecto al criterio.' },
  ];
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.post('/api/ai/generate-instrument', async (req, res) => {
    try {
      const body = (req.body ?? {}) as GenerateInstrumentBody;
      const instrumentType: InstrumentKind =
        body.instrumentType === 'rating_scale' || body.instrumentType === 'checklist'
          ? body.instrumentType
          : 'rubric';

      const topic = String(body.topic ?? '').trim();
      const subject = String(body.subject ?? '').trim() || 'General';
      const gradeLevel = String(body.gradeLevel ?? '').trim() || 'Educación básica / media';
      const learningObjective = String(body.learningObjective ?? '').trim();
      const extraContext = String(body.extraContext ?? '').trim();
      const criteriaCount = Math.min(12, Math.max(2, Number(body.criteriaCount) || 5));
      const requestedLevels = instrumentType === 'checklist' ? 2 : Math.min(5, Math.max(3, Number(body.levelsCount) || 4));
      const scaleStyle = String(body.scaleStyle ?? 'quality');

      if (!topic || topic.length < 3) {
        res.status(400).json({ error: 'Describe el tema o producto a evaluar (mínimo 3 caracteres).' });
        return;
      }

      const ai = getAiClient();
      const fallbackLevels = buildDefaultLevels(instrumentType, requestedLevels, scaleStyle);

      const typeLabel =
        instrumentType === 'rubric'
          ? 'Rúbrica analítica'
          : instrumentType === 'rating_scale'
            ? 'Escala estimativa'
            : 'Lista de cotejo';

      const typeRules =
        instrumentType === 'rubric'
          ? `Crea exactamente ${requestedLevels} niveles de desempeño ordenados de mayor a menor puntaje (por ejemplo: Destacado, Competente, En proceso, Requiere apoyo). Para cada criterio incluye un descriptor detallado y observable por cada levelIndex (0 a ${requestedLevels - 1}) que describa concretamente qué evidencia se observa en ese nivel.`
          : instrumentType === 'rating_scale'
            ? `Crea exactamente ${requestedLevels} niveles de escala ordenados de mayor a menor puntaje (${scaleStyle === 'frequency' ? 'escala de frecuencia como Siempre, Casi siempre, A veces, Nunca' : 'escala de calidad como Excelente, Muy bien, Bien, En proceso'}). Para cada indicador incluye una breve pauta de observación para cada levelIndex (0 a ${requestedLevels - 1}).`
            : `Crea exactamente 2 niveles: índice 0 = "Sí cumple" (1 punto) e índice 1 = "No cumple" (0 puntos). Cada criterio debe ser un indicador dicotómico concreto y verificable. Para cada indicador incluye el texto breve de verificación para ambos índices (0 y 1).`;

      const prompt = [
        `Eres un especialista en diseño curricular y evaluación formativa en español.`,
        `Genera un instrumento de tipo: ${typeLabel}.`,
        `Tema o actividad a evaluar: ${topic}`,
        `Asignatura / área: ${subject}`,
        `Nivel educativo: ${gradeLevel}`,
        learningObjective ? `Aprendizaje esperado / competencia: ${learningObjective}` : '',
        extraContext ? `Contexto adicional del docente: ${extraContext}` : '',
        `Cantidad exacta de criterios/indicadores: ${criteriaCount}.`,
        typeRules,
        `Redacta todo en español claro, inclusivo y aplicable tanto por docentes como en procesos de autoevaluación y coevaluación estudiantil.`,
        `Asigna pesos/puntajes coherentes (por ejemplo, weight = 1 o puntos proporcionales a la importancia del criterio) y asegúrate de que los índices levelIndex vayan estrictamente de 0 a ${requestedLevels - 1}.`,
      ]
        .filter(Boolean)
        .join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Responde únicamente con JSON válido acorde al esquema. Evita texto genérico o ambiguo; redacta indicadores observables y evaluables.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING, description: 'Título claro del instrumento de evaluación.' },
              instructions: { type: Type.STRING, description: 'Instrucciones breves para quien evalúa.' },
              levels: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    points: { type: Type.NUMBER },
                    description: { type: Type.STRING },
                  },
                  required: ['label', 'points', 'description'],
                },
              },
              criteria: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    weight: { type: Type.NUMBER },
                    descriptors: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          levelIndex: { type: Type.INTEGER },
                          text: { type: Type.STRING },
                        },
                        required: ['levelIndex', 'text'],
                      },
                    },
                  },
                  required: ['title', 'description', 'weight', 'descriptors'],
                },
              },
            },
            required: ['title', 'instructions', 'levels', 'criteria'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('La IA no devolvió contenido.');
      }

      const parsed = JSON.parse(rawText) as RawAiInstrument;

      const normalizedLevels =
        Array.isArray(parsed.levels) && parsed.levels.length >= 2
          ? parsed.levels.slice(0, 8).map((lvl, idx) => ({
              id: `lvl_${idx + 1}`,
              label: String(lvl.label || fallbackLevels[idx]?.label || `Nivel ${idx + 1}`).slice(0, 60),
              points:
                instrumentType === 'checklist'
                  ? idx === 0
                    ? 1
                    : 0
                  : Number.isFinite(Number(lvl.points))
                    ? Math.max(0, Number(lvl.points))
                    : Math.max(0, requestedLevels - idx),
              description: String(lvl.description || '').slice(0, 240),
            }))
          : fallbackLevels;

      const maxLevelPoints = Math.max(...normalizedLevels.map((l) => l.points), 1);

      const normalizedCriteria = (Array.isArray(parsed.criteria) ? parsed.criteria : [])
        .slice(0, 30)
        .map((crit, idx) => {
          const descriptorsMap: Record<string, string> = {};
          const rawDescriptors = Array.isArray(crit.descriptors) ? crit.descriptors : [];
          normalizedLevels.forEach((lvl, lvlIdx) => {
            const match = rawDescriptors.find((d) => Number(d.levelIndex) === lvlIdx);
            descriptorsMap[lvl.id] = String(match?.text || lvl.description || '').slice(0, 500);
          });
          const weight = Number.isFinite(Number(crit.weight)) && Number(crit.weight) > 0 ? Number(crit.weight) : 1;
          return {
            id: `crit_${idx + 1}`,
            title: String(crit.title || `Criterio ${idx + 1}`).slice(0, 140),
            description: String(crit.description || '').slice(0, 320),
            weight,
            descriptors: descriptorsMap,
          };
        });

      const maxScore = normalizedCriteria.reduce((acc, c) => acc + c.weight * maxLevelPoints, 0);

      res.json({
        title: String(parsed.title || `${typeLabel}: ${topic}`).slice(0, 180),
        type: instrumentType,
        subject: subject.slice(0, 120),
        gradeLevel: gradeLevel.slice(0, 80),
        learningObjective: learningObjective.slice(0, 600),
        instructions: String(
          parsed.instructions || 'Selecciona el nivel que mejor describa el desempeño observado en cada criterio.'
        ).slice(0, 1000),
        levels: normalizedLevels,
        criteria: normalizedCriteria,
        maxScore: Number(maxScore.toFixed(2)),
        generatedWithAi: true,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Error al generar el instrumento con IA.';
      if (msg === 'GEMINI_API_KEY_MISSING') {
        res.status(503).json({
          error: 'No se encontró la clave GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }
      console.error('Error /api/ai/generate-instrument:', error);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/ai/parse-instrument', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { rawText?: string; preferredType?: InstrumentKind };
      const rawText = String(body.rawText ?? '').trim();
      if (rawText.length < 10) {
        res.status(400).json({ error: 'Pega el contenido del instrumento (mínimo 10 caracteres).' });
        return;
      }

      const ai = getAiClient();
      const preferredHint =
        body.preferredType === 'rubric' || body.preferredType === 'rating_scale' || body.preferredType === 'checklist'
          ? `El docente indicó que el tipo preferido es: ${body.preferredType}.`
          : 'Detecta automáticamente si corresponde mejor a rubric (rúbrica), rating_scale (escala estimativa) o checklist (lista de cotejo).';

      const prompt = [
        `Convierte el siguiente texto copiado por un docente desde Word, Excel, PDF o texto plano en un instrumento de evaluación educativa estructurado.`,
        `Respeta fielmente los criterios, indicadores, niveles, puntajes y descriptores presentes en el texto original sin inventar contenido innecesario.`,
        preferredHint,
        `Asegúrate de que levelIndex corresponda exactamente a cada nivel de 0 a levels.length - 1.`,
        `Si el texto es una lista de cotejo (indicadores con Sí/No o Cumple/No cumple), usa 2 niveles: "Sí cumple" (1 punto) y "No cumple" (0 puntos).`,
        `Texto pegado:\n"""\n${rawText.slice(0, 14000)}\n"""`,
      ].join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Extrae y estructura fielmente el instrumento de evaluación en JSON válido acorde al esquema. Todo en español claro.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              type: { type: Type.STRING, description: 'Valores permitidos: rubric, rating_scale, checklist' },
              subject: { type: Type.STRING },
              gradeLevel: { type: Type.STRING },
              instructions: { type: Type.STRING },
              levels: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    label: { type: Type.STRING },
                    points: { type: Type.NUMBER },
                    description: { type: Type.STRING },
                  },
                  required: ['label', 'points', 'description'],
                },
              },
              criteria: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    description: { type: Type.STRING },
                    weight: { type: Type.NUMBER },
                    descriptors: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          levelIndex: { type: Type.INTEGER },
                          text: { type: Type.STRING },
                        },
                        required: ['levelIndex', 'text'],
                      },
                    },
                  },
                  required: ['title', 'description', 'weight', 'descriptors'],
                },
              },
            },
            required: ['title', 'type', 'instructions', 'levels', 'criteria'],
          },
        },
      });

      const parsedRaw = (response.text ?? '').trim();
      if (!parsedRaw) {
        throw new Error('La IA no pudo interpretar el texto pegado.');
      }

      const parsed = JSON.parse(parsedRaw) as RawAiInstrument & {
        type?: string;
        subject?: string;
        gradeLevel?: string;
      };

      const detectedType: InstrumentKind =
        parsed.type === 'rating_scale' || parsed.type === 'checklist' || parsed.type === 'rubric'
          ? parsed.type
          : body.preferredType || 'rubric';

      const fallbackLevels = buildDefaultLevels(detectedType, 4);

      const normalizedLevels =
        Array.isArray(parsed.levels) && parsed.levels.length >= 2
          ? parsed.levels.slice(0, 8).map((lvl, idx) => ({
              id: `lvl_${idx + 1}`,
              label: String(lvl.label || fallbackLevels[idx]?.label || `Nivel ${idx + 1}`).slice(0, 60),
              points:
                detectedType === 'checklist'
                  ? idx === 0
                    ? 1
                    : 0
                  : Number.isFinite(Number(lvl.points))
                    ? Math.max(0, Number(lvl.points))
                    : Math.max(0, 4 - idx),
              description: String(lvl.description || '').slice(0, 240),
            }))
          : fallbackLevels;

      const maxLevelPoints = Math.max(...normalizedLevels.map((l) => l.points), 1);

      const normalizedCriteria = (Array.isArray(parsed.criteria) ? parsed.criteria : [])
        .slice(0, 30)
        .map((crit, idx) => {
          const descriptorsMap: Record<string, string> = {};
          const rawDescriptors = Array.isArray(crit.descriptors) ? crit.descriptors : [];
          normalizedLevels.forEach((lvl, lvlIdx) => {
            const match = rawDescriptors.find((d) => Number(d.levelIndex) === lvlIdx);
            descriptorsMap[lvl.id] = String(match?.text || lvl.description || '').slice(0, 500);
          });
          const weight = Number.isFinite(Number(crit.weight)) && Number(crit.weight) > 0 ? Number(crit.weight) : 1;
          return {
            id: `crit_${idx + 1}`,
            title: String(crit.title || `Criterio ${idx + 1}`).slice(0, 140),
            description: String(crit.description || '').slice(0, 320),
            weight,
            descriptors: descriptorsMap,
          };
        });

      if (normalizedCriteria.length === 0) {
        throw new Error('No se detectaron criterios evaluables en el texto pegado.');
      }

      const maxScore = normalizedCriteria.reduce((acc, c) => acc + c.weight * maxLevelPoints, 0);

      res.json({
        title: String(parsed.title || 'Instrumento importado').slice(0, 180),
        type: detectedType,
        subject: String(parsed.subject || '').slice(0, 120),
        gradeLevel: String(parsed.gradeLevel || '').slice(0, 80),
        learningObjective: '',
        instructions: String(
          parsed.instructions || 'Selecciona el nivel que mejor describa el desempeño observado en cada criterio.'
        ).slice(0, 1000),
        levels: normalizedLevels,
        criteria: normalizedCriteria,
        maxScore: Number(maxScore.toFixed(2)),
        generatedWithAi: true,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Error al interpretar el instrumento.';
      if (msg === 'GEMINI_API_KEY_MISSING') {
        res.status(503).json({
          error: 'No se encontró la clave GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }
      console.error('Error /api/ai/parse-instrument:', error);
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/ai/analyze-results', async (req, res) => {
    try {
      const body = (req.body ?? {}) as AnalyzeResultsBody;
      const ai = getAiClient();

      const prompt = [
        `Analiza los resultados agregados y anónimos de una evaluación educativa en español.`,
        `Sesión: ${body.sessionTitle || 'Evaluación grupal'}`,
        `Instrumento: ${body.instrumentTitle || 'Instrumento'} (${body.instrumentType || 'rubric'})`,
        `Participación: ${body.evaluatedStudents ?? 0} de ${body.totalStudents ?? 0} alumnos evaluados`,
        `Promedio general: ${body.averagePercentage ?? 0}%`,
        body.selfAverage !== null && body.selfAverage !== undefined
          ? `Promedio autoevaluación: ${body.selfAverage}%`
          : '',
        body.peerAverage !== null && body.peerAverage !== undefined
          ? `Promedio coevaluación: ${body.peerAverage}%`
          : '',
        body.teacherAverage !== null && body.teacherAverage !== undefined
          ? `Promedio evaluación docente: ${body.teacherAverage}%`
          : '',
        `Desempeño por criterio: ${(body.criteriaBreakdown || []).map((c) => `${c.title}: ${c.averagePct}%`).join('; ')}`,
        body.sampleComments && body.sampleComments.length > 0
          ? `Comentarios anónimos de reflexión/pares: ${body.sampleComments.slice(0, 10).join(' | ')}`
          : '',
        `Genera un diagnóstico pedagógico conciso y accionable para el docente en español.`,
      ]
        .filter(Boolean)
        .join('\n');

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction:
            'Eres asesor pedagógico experto en evaluación formativa. Responde en JSON con recomendaciones prácticas y claras.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
              opportunities: { type: Type.ARRAY, items: { type: Type.STRING } },
              recommendations: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['summary', 'strengths', 'opportunities', 'recommendations'],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      const parsed = JSON.parse(rawText);
      res.json(parsed);
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Error al analizar resultados.';
      if (msg === 'GEMINI_API_KEY_MISSING') {
        res.status(503).json({
          error: 'No se encontró la clave GEMINI_API_KEY en el servidor. Configúrala en Settings > Secrets.',
        });
        return;
      }
      console.error('Error /api/ai/analyze-results:', error);
      res.status(500).json({ error: msg });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EvalúaIA server running on http://0.0.0.0:${PORT}`);
  });
}

startServer();
