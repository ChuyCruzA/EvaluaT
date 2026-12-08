export type InstrumentType = 'rubric' | 'rating_scale' | 'checklist';

export type SessionMode =
  | 'self'
  | 'peer'
  | 'teacher'
  | 'both'
  | 'self_teacher'
  | 'peer_teacher'
  | 'all';

export type EvaluationType = 'self' | 'peer' | 'teacher';

export interface EvaluationLevel {
  id: string;
  label: string;
  points: number;
  description: string;
}

export interface EvaluationCriterion {
  id: string;
  title: string;
  description: string;
  weight: number;
  descriptors: Record<string, string>;
}

export interface EvaluationInstrument {
  id: string;
  teacherId: string;
  title: string;
  type: InstrumentType;
  subject: string;
  gradeLevel: string;
  learningObjective: string;
  instructions: string;
  maxScore: number;
  levels: EvaluationLevel[];
  criteria: EvaluationCriterion[];
  generatedWithAi: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StudentGroup {
  id: string;
  teacherId: string;
  name: string;
  subject: string;
  academicTerm: string;
  description: string;
  studentCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface GroupStudent {
  id: string;
  teacherId: string;
  groupId: string;
  fullName: string;
  code: string;
  email: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface RosterStudent {
  id: string;
  fullName: string;
  code: string;
}

export interface InstrumentSnapshot {
  title: string;
  type: InstrumentType;
  instructions: string;
  maxScore: number;
  levels: EvaluationLevel[];
  criteria: EvaluationCriterion[];
}

export interface EvaluationSession {
  id: string;
  teacherId: string;
  instrumentId: string;
  groupId: string;
  title: string;
  groupName: string;
  mode: SessionMode;
  isActive: boolean;
  allowComments: boolean;
  requireAccessPin: boolean;
  instrumentSnapshot: InstrumentSnapshot;
  rosterSnapshot: RosterStudent[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CriterionSelection {
  levelId: string;
  levelLabel: string;
  points: number;
}

export interface EvaluationSubmission {
  id: string;
  sessionId: string;
  teacherId: string;
  evaluationType: EvaluationType;
  evaluatorId: string;
  evaluatorName: string;
  targetStudentId: string;
  targetStudentName: string;
  selections: Record<string, CriterionSelection>;
  totalScore: number;
  maxScore: number;
  percentage: number;
  comment: string;
  accessPinAttempt: string;
  createdAt?: unknown;
}

export interface AiReportInsights {
  summary: string;
  strengths: string[];
  opportunities: string[];
  recommendations: string[];
}

// Sincronizado con firebase-blueprint.json y firestore.rules
export const FIELD_LIMITS = {
  groupName: 120,
  subject: 120,
  academicTerm: 60,
  description: 500,
  studentName: 120,
  studentCode: 40,
  email: 160,
  instrumentTitle: 180,
  gradeLevel: 80,
  learningObjective: 600,
  instructions: 1000,
  comment: 1000,
  pinMin: 4,
  pinMax: 12,
  maxCriteria: 30,
  maxLevels: 8,
  maxRoster: 200,
} as const;

export function getInstrumentTypeLabel(type: InstrumentType): string {
  switch (type) {
    case 'rubric':
      return 'Rúbrica analítica';
    case 'rating_scale':
      return 'Escala estimativa';
    case 'checklist':
      return 'Lista de cotejo';
  }
}

export function getEnabledModes(mode: SessionMode): {
  self: boolean;
  peer: boolean;
  teacher: boolean;
} {
  return {
    self: mode === 'self' || mode === 'both' || mode === 'self_teacher' || mode === 'all',
    peer: mode === 'peer' || mode === 'both' || mode === 'peer_teacher' || mode === 'all',
    teacher: mode === 'teacher' || mode === 'self_teacher' || mode === 'peer_teacher' || mode === 'all',
  };
}

export function buildSessionMode(flags: {
  self: boolean;
  peer: boolean;
  teacher: boolean;
}): SessionMode {
  const { self, peer, teacher } = flags;
  if (self && peer && teacher) return 'all';
  if (self && peer) return 'both';
  if (self && teacher) return 'self_teacher';
  if (peer && teacher) return 'peer_teacher';
  if (self) return 'self';
  if (peer) return 'peer';
  return 'teacher';
}

export function getSessionModeLabel(mode: SessionMode): string {
  const flags = getEnabledModes(mode);
  const parts: string[] = [];
  if (flags.self) parts.push('Autoevaluación');
  if (flags.peer) parts.push('Coevaluación');
  if (flags.teacher) parts.push('Heteroevaluación');
  return parts.join(' + ') || 'Heteroevaluación';
}

export function getEvaluationTypeLabel(type: EvaluationType): string {
  switch (type) {
    case 'self':
      return 'Autoevaluación';
    case 'peer':
      return 'Coevaluación';
    case 'teacher':
      return 'Heteroevaluación (Docente)';
  }
}

export function calculateMaxScore(levels: EvaluationLevel[], criteria: EvaluationCriterion[]): number {
  if (!levels.length || !criteria.length) return 0;
  const maxPoints = Math.max(...levels.map((l) => Number(l.points) || 0), 0);
  const total = criteria.reduce((sum, crit) => sum + (Number(crit.weight) || 1) * maxPoints, 0);
  return Number(total.toFixed(2));
}

export function calculateSubmissionTotals(
  criteria: EvaluationCriterion[],
  levels: EvaluationLevel[],
  selections: Record<string, CriterionSelection>
): { totalScore: number; maxScore: number; percentage: number } {
  const maxScore = calculateMaxScore(levels, criteria);
  const totalScore = criteria.reduce((sum, crit) => {
    const sel = selections[crit.id];
    if (!sel) return sum;
    return sum + (Number(sel.points) || 0) * (Number(crit.weight) || 1);
  }, 0);
  const roundedTotal = Number(totalScore.toFixed(2));
  const percentage = maxScore > 0 ? Math.min(100, Math.max(0, Number(((roundedTotal / maxScore) * 100).toFixed(1)))) : 0;
  return { totalScore: roundedTotal, maxScore, percentage };
}

export interface ParsedStudentCandidate {
  fullName: string;
  code: string;
  email: string;
  isDuplicate: boolean;
}

export function parseBulkStudentList(
  rawText: string,
  existingStudents: Array<{ fullName: string; code: string }>
): ParsedStudentCandidate[] {
  const existingNames = new Set(existingStudents.map((s) => s.fullName.trim().toLowerCase()));
  const seenNames = new Set<string>();

  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const results: ParsedStudentCandidate[] = [];

  for (const rawLine of lines) {
    // Quitar numeración inicial común: "1.", "01)", "12 - ", etc.
    const cleaned = rawLine.replace(/^\s*\d{1,3}[\.\)\-:]\s+/, '').trim();
    if (!cleaned) continue;

    let fullName = '';
    let code = '';
    let email = '';

    // Separar por tabulador, punto y coma, pipe o coma
    const parts = cleaned.split(/[\t;|,]+/).map((p) => p.trim()).filter(Boolean);

    if (parts.length === 1) {
      // Detectar si viene "Nombre Apellido - MAT123" o "MAT123 Nombre Apellido"
      const dashParts = parts[0].split(/\s+-\s+/);
      if (dashParts.length === 2 && dashParts[1].length <= 24 && /^[A-Za-z0-9_-]+$/.test(dashParts[1])) {
        fullName = dashParts[0].trim();
        code = dashParts[1].trim();
      } else {
        fullName = parts[0];
      }
    } else {
      for (const part of parts) {
        if (!email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(part)) {
          email = part.slice(0, FIELD_LIMITS.email);
        } else if (!code && part.length <= 24 && /^[A-Za-z0-9_-]{2,24}$/.test(part) && /\d/.test(part)) {
          code = part.slice(0, FIELD_LIMITS.studentCode);
        } else if (!fullName) {
          fullName = part;
        } else if (parts.length >= 2 && !code && part.length <= 24 && !part.includes(' ')) {
          code = part.slice(0, FIELD_LIMITS.studentCode);
        } else {
          fullName = `${fullName} ${part}`.trim();
        }
      }
    }

    fullName = fullName.slice(0, FIELD_LIMITS.studentName).trim();
    if (!fullName) continue;

    // Saltar encabezados obvios pegados desde Excel
    const lower = fullName.toLowerCase();
    if ((lower === 'nombre' || lower === 'nombre completo' || lower === 'alumno' || lower === 'estudiante') && results.length === 0) {
      continue;
    }

    const isDuplicate = existingNames.has(lower) || seenNames.has(lower);
    seenNames.add(lower);

    results.push({
      fullName,
      code: code.slice(0, FIELD_LIMITS.studentCode),
      email: email.slice(0, FIELD_LIMITS.email),
      isDuplicate,
    });
  }

  return results;
}

export interface ClipboardParsedInstrument {
  detectedFormat: 'table' | 'checklist' | 'unstructured';
  draft: Omit<EvaluationInstrument, 'id' | 'teacherId'> | null;
}

function parseLevelHeaderCell(rawCell: string, fallbackPoints: number): { label: string; points: number } {
  const cleaned = rawCell.trim();
  const parenMatch = cleaned.match(/^(.*?)\s*[\(\[]\s*(\d+(?:[.,]\d+)?)\s*(?:pts?|puntos?)?\s*[\)\]]$/i);
  if (parenMatch) {
    const pts = Number(parenMatch[2].replace(',', '.'));
    return {
      label: parenMatch[1].trim().slice(0, 60) || cleaned.slice(0, 60),
      points: Number.isFinite(pts) ? Math.max(0, pts) : fallbackPoints,
    };
  }
  const trailingNumMatch = cleaned.match(/^(.*?)\s*[-:]\s*(\d+(?:[.,]\d+)?)\s*(?:pts?|puntos?)?$/i);
  if (trailingNumMatch) {
    const pts = Number(trailingNumMatch[2].replace(',', '.'));
    return {
      label: trailingNumMatch[1].trim().slice(0, 60) || cleaned.slice(0, 60),
      points: Number.isFinite(pts) ? Math.max(0, pts) : fallbackPoints,
    };
  }
  return {
    label: cleaned.slice(0, 60),
    points: fallbackPoints,
  };
}

export function parseClipboardInstrument(
  rawText: string,
  preferredType: InstrumentType | 'auto' = 'auto'
): ClipboardParsedInstrument {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { detectedFormat: 'unstructured', draft: null };
  }

  const rawLines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (rawLines.length === 0) {
    return { detectedFormat: 'unstructured', draft: null };
  }

  // 1. Detectar tabla Markdown (| ... | ... |) o tabla TSV (Excel / Word / Google Sheets)
  const isMarkdownTable = rawLines.filter((l) => l.includes('|')).length >= 2;
  const isTsvTable = rawLines.filter((l) => l.includes('\t')).length >= 2;

  if (isMarkdownTable || isTsvTable) {
    let titleCandidate = '';
    const tableLines = rawLines.filter((l) => {
      if (isMarkdownTable) {
        if (!l.includes('|')) {
          if (!titleCandidate && l.length <= 120) titleCandidate = l.replace(/^#+\s*/, '').trim();
          return false;
        }
        // Omitir línea separadora de markdown |---|---|
        if (/^\|?[\s:-]+(\|[\s:-]+)+\|?$/.test(l)) return false;
        return true;
      }
      if (!l.includes('\t')) {
        if (!titleCandidate && l.length <= 120) titleCandidate = l.trim();
        return false;
      }
      return true;
    });

    const splitRow = (line: string): string[] => {
      if (isMarkdownTable) {
        return line
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());
      }
      return line.split('\t').map((c) => c.trim());
    };

    const rows = tableLines.map(splitRow).filter((r) => r.length >= 2);
    if (rows.length >= 2) {
      const headerRow = rows[0];
      // Determinar si la primera columna es encabezado de criterio
      const firstHeaderLower = headerRow[0].toLowerCase();
      const hasCriterionCol =
        rows[1].length === headerRow.length ||
        /criterio|indicador|aspecto|categor|dimensi|rasgo|elemento/i.test(firstHeaderLower);

      const levelCells = hasCriterionCol ? headerRow.slice(1) : headerRow;
      if (levelCells.length >= 2 && levelCells.length <= FIELD_LIMITS.maxLevels) {
        const levels: EvaluationLevel[] = levelCells.map((cell, idx) => {
          const fallbackPts = levelCells.length === 2 ? (idx === 0 ? 1 : 0) : Math.max(1, levelCells.length - idx);
          const parsed = parseLevelHeaderCell(cell, fallbackPts);
          return {
            id: `lvl_${idx + 1}`,
            label: parsed.label || `Nivel ${idx + 1}`,
            points: parsed.points,
            description: '',
          };
        });

        const criteriaRows = rows.slice(1).slice(0, FIELD_LIMITS.maxCriteria);
        const criteria: EvaluationCriterion[] = criteriaRows.map((row, rIdx) => {
          const critTitle = (row[0] || `Criterio ${rIdx + 1}`).slice(0, 140);
          const descriptors: Record<string, string> = {};
          levels.forEach((lvl, lIdx) => {
            const cellVal = row[lIdx + 1] ?? '';
            descriptors[lvl.id] = cellVal.slice(0, 500);
          });
          return {
            id: `crit_${rIdx + 1}`,
            title: critTitle,
            description: '',
            weight: 1,
            descriptors,
          };
        });

        const hasLongDescriptors = criteria.some((c) =>
          Object.values(c.descriptors).some((d) => d.trim().length > 18)
        );
        const inferredType: InstrumentType =
          preferredType !== 'auto'
            ? preferredType
            : levels.length === 2 && !hasLongDescriptors
              ? 'checklist'
              : hasLongDescriptors
                ? 'rubric'
                : 'rating_scale';

        return {
          detectedFormat: 'table',
          draft: {
            title: (titleCandidate || 'Instrumento importado del portapapeles').slice(0, FIELD_LIMITS.instrumentTitle),
            type: inferredType,
            subject: '',
            gradeLevel: '',
            learningObjective: '',
            instructions: 'Selecciona el nivel que mejor describa el desempeño observado en cada criterio.',
            levels,
            criteria,
            maxScore: calculateMaxScore(levels, criteria),
            generatedWithAi: false,
          },
        };
      }
    }
  }

  // 2. Detectar lista simple de indicadores (lista de cotejo o escala estimativa rápida)
  const bulletLines = rawLines.filter((l) => l.length >= 4);
  if (bulletLines.length >= 2 && bulletLines.length <= 25 && bulletLines.every((l) => l.length <= 220)) {
    let titleCandidate = '';
    const itemLines = [...bulletLines];
    if (
      itemLines.length >= 3 &&
      !/^(\d+[\.\)]|[-*•\[])/.test(itemLines[0]) &&
      (/^(\d+[\.\)]|[-*•\[])/.test(itemLines[1]) || itemLines[0].endsWith(':'))
    ) {
      titleCandidate = itemLines.shift()!.replace(/[:#]+$/, '').trim();
    }

    const typeToUse: InstrumentType =
      preferredType === 'rubric' || preferredType === 'rating_scale' ? preferredType : 'checklist';

    const levels: EvaluationLevel[] =
      typeToUse === 'checklist'
        ? [
            { id: 'lvl_1', label: 'Sí cumple', points: 1, description: 'Cumple con el indicador' },
            { id: 'lvl_2', label: 'No cumple', points: 0, description: 'No cumple con el indicador' },
          ]
        : [
            { id: 'lvl_1', label: 'Excelente', points: 4, description: 'Desempeño sobresaliente' },
            { id: 'lvl_2', label: 'Muy bien', points: 3, description: 'Desempeño adecuado' },
            { id: 'lvl_3', label: 'En proceso', points: 2, description: 'Requiere fortalecimiento' },
            { id: 'lvl_4', label: 'Requiere apoyo', points: 1, description: 'Evidencia inicial' },
          ];

    const criteria: EvaluationCriterion[] = itemLines.slice(0, FIELD_LIMITS.maxCriteria).map((line, idx) => {
      const cleanItem = line
        .replace(/^\s*(?:\[[ xX]?\]|\d{1,2}[\.\)\-:]|[-*•])\s*/, '')
        .replace(/\s*\((?:sí\/no|si\/no|cumple\/no cumple)\)\s*$/i, '')
        .trim()
        .slice(0, 140);

      const descriptors: Record<string, string> = {};
      levels.forEach((lvl) => {
        descriptors[lvl.id] = lvl.description;
      });

      return {
        id: `crit_${idx + 1}`,
        title: cleanItem || `Indicador ${idx + 1}`,
        description: '',
        weight: 1,
        descriptors,
      };
    });

    return {
      detectedFormat: 'checklist',
      draft: {
        title: (titleCandidate || 'Instrumento pegado del portapapeles').slice(0, FIELD_LIMITS.instrumentTitle),
        type: typeToUse,
        subject: '',
        gradeLevel: '',
        learningObjective: '',
        instructions: 'Marca la opción correspondiente para cada indicador observado.',
        levels,
        criteria,
        maxScore: calculateMaxScore(levels, criteria),
        generatedWithAi: false,
      },
    };
  }

  return { detectedFormat: 'unstructured', draft: null };
}

