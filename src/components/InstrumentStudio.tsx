import { useMemo, useState } from 'react';
import { deleteDoc, doc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  ArrowDown,
  ArrowUp,
  ClipboardPaste,
  Copy,
  FilePlus2,
  Pencil,
  Plus,
  Printer,
  QrCode,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { db, generateSafeId, handleFirestoreError, OperationType } from '../firebase';
import {
  calculateMaxScore,
  type EvaluationCriterion,
  type EvaluationInstrument,
  type EvaluationLevel,
  FIELD_LIMITS,
  getInstrumentTypeLabel,
  type InstrumentType,
  parseClipboardInstrument,
} from '../types';

interface InstrumentStudioProps {
  teacherId: string;
  instruments: EvaluationInstrument[];
  onInstrumentsChanged: () => void;
  onCreateSessionFromInstrument: (instrumentId: string) => void;
  initialOpenAiModal?: boolean;
  onConsumeAiModalTrigger?: () => void;
}

function createEmptyLevels(type: InstrumentType): EvaluationLevel[] {
  if (type === 'checklist') {
    return [
      { id: 'lvl_1', label: 'Sí cumple', points: 1, description: 'Evidencia completa' },
      { id: 'lvl_2', label: 'No cumple', points: 0, description: 'Evidencia ausente' },
    ];
  }
  if (type === 'rating_scale') {
    return [
      { id: 'lvl_1', label: 'Siempre', points: 4, description: 'Lo demuestra constantemente' },
      { id: 'lvl_2', label: 'Casi siempre', points: 3, description: 'Lo demuestra en la mayoría de ocasiones' },
      { id: 'lvl_3', label: 'A veces', points: 2, description: 'Lo demuestra de forma intermitente' },
      { id: 'lvl_4', label: 'Nunca', points: 1, description: 'No lo demuestra' },
    ];
  }
  return [
    { id: 'lvl_1', label: 'Destacado', points: 4, description: 'Dominio sobresaliente del criterio' },
    { id: 'lvl_2', label: 'Competente', points: 3, description: 'Cumple adecuadamente con lo esperado' },
    { id: 'lvl_3', label: 'En proceso', points: 2, description: 'Cumple parcialmente con áreas de mejora' },
    { id: 'lvl_4', label: 'Requiere apoyo', points: 1, description: 'Evidencia inicial insuficiente' },
  ];
}

function createEmptyDraft(type: InstrumentType = 'rubric'): Omit<EvaluationInstrument, 'id' | 'teacherId'> {
  const levels = createEmptyLevels(type);
  const descriptors: Record<string, string> = {};
  levels.forEach((l) => {
    descriptors[l.id] = l.description;
  });
  const criteria: EvaluationCriterion[] = [
    {
      id: 'crit_1',
      title: 'Criterio 1',
      description: 'Describe lo que se observará en este criterio.',
      weight: 1,
      descriptors,
    },
  ];
  return {
    title: '',
    type,
    subject: '',
    gradeLevel: '',
    learningObjective: '',
    instructions: 'Selecciona el nivel que mejor describa el desempeño observado en cada criterio.',
    levels,
    criteria,
    maxScore: calculateMaxScore(levels, criteria),
    generatedWithAi: false,
  };
}

export function InstrumentStudio({
  teacherId,
  instruments,
  onInstrumentsChanged,
  onCreateSessionFromInstrument,
  initialOpenAiModal,
  onConsumeAiModalTrigger,
}: InstrumentStudioProps) {
  const [filterType, setFilterType] = useState<'all' | InstrumentType>('all');
  const [searchTerm, setSearchTerm] = useState('');

  // Estado del editor o vista de asistente IA
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Omit<EvaluationInstrument, 'id' | 'teacherId'> | null>(null);
  const [saving, setSaving] = useState(false);

  // Modal generador IA
  const [showAiModal, setShowAiModal] = useState(Boolean(initialOpenAiModal));
  const [aiType, setAiType] = useState<InstrumentType>('rubric');
  const [aiTopic, setAiTopic] = useState('');
  const [aiSubject, setAiSubject] = useState('');
  const [aiGrade, setAiGrade] = useState('Secundaria');
  const [aiObjective, setAiObjective] = useState('');
  const [aiCriteriaCount, setAiCriteriaCount] = useState(5);
  const [aiLevelsCount, setAiLevelsCount] = useState(4);
  const [aiScaleStyle, setAiScaleStyle] = useState('quality');
  const [aiExtraContext, setAiExtraContext] = useState('');
  const [generatingAi, setGeneratingAi] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Modal pegar desde portapapeles
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [pasteRawText, setPasteRawText] = useState('');
  const [pastePreferredType, setPastePreferredType] = useState<'auto' | InstrumentType>('auto');
  const [parsingWithAi, setParsingWithAi] = useState(false);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [clipboardTip, setClipboardTip] = useState<string | null>(null);

  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const parsedClipboard = useMemo(
    () => parseClipboardInstrument(pasteRawText, pastePreferredType),
    [pasteRawText, pastePreferredType]
  );

  if (initialOpenAiModal && onConsumeAiModalTrigger) {
    onConsumeAiModalTrigger();
  }

  const filteredInstruments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return instruments.filter((inst) => {
      if (filterType !== 'all' && inst.type !== filterType) return false;
      if (!q) return true;
      return (
        inst.title.toLowerCase().includes(q) ||
        inst.subject.toLowerCase().includes(q) ||
        inst.gradeLevel.toLowerCase().includes(q)
      );
    });
  }, [instruments, filterType, searchTerm]);

  function openNewManual(type: InstrumentType) {
    setEditingId(null);
    setDraft(createEmptyDraft(type));
    setNotice(null);
  }

  function openEditInstrument(inst: EvaluationInstrument) {
    setEditingId(inst.id);
    setDraft({
      title: inst.title,
      type: inst.type,
      subject: inst.subject,
      gradeLevel: inst.gradeLevel,
      learningObjective: inst.learningObjective,
      instructions: inst.instructions,
      levels: inst.levels.map((l) => ({ ...l })),
      criteria: inst.criteria.map((c) => ({ ...c, descriptors: { ...c.descriptors } })),
      maxScore: inst.maxScore,
      generatedWithAi: inst.generatedWithAi,
    });
    setNotice(null);
  }

  async function handleDuplicateInstrument(inst: EvaluationInstrument) {
    const newId = generateSafeId('ins');
    const path = `instruments/${newId}`;
    try {
      await setDoc(doc(db, 'instruments', newId), {
        teacherId,
        title: `${inst.title} (Copia)`.slice(0, FIELD_LIMITS.instrumentTitle),
        type: inst.type,
        subject: inst.subject,
        gradeLevel: inst.gradeLevel,
        learningObjective: inst.learningObjective,
        instructions: inst.instructions,
        maxScore: inst.maxScore,
        levels: inst.levels,
        criteria: inst.criteria,
        generatedWithAi: inst.generatedWithAi,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      onInstrumentsChanged();
      setNotice({ type: 'ok', text: 'Instrumento duplicado correctamente.' });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }

  async function handleDeleteInstrument(inst: EvaluationInstrument) {
    const path = `instruments/${inst.id}`;
    try {
      await deleteDoc(doc(db, 'instruments', inst.id));
      onInstrumentsChanged();
      setNotice({ type: 'ok', text: `Instrumento "${inst.title}" eliminado.` });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  async function handleGenerateWithAi(e: React.FormEvent) {
    e.preventDefault();
    setAiError(null);
    if (aiTopic.trim().length < 3) {
      setAiError('Describe el tema o actividad a evaluar.');
      return;
    }

    setGeneratingAi(true);
    try {
      const response = await fetch('/api/ai/generate-instrument', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instrumentType: aiType,
          topic: aiTopic.trim(),
          subject: aiSubject.trim(),
          gradeLevel: aiGrade.trim(),
          learningObjective: aiObjective.trim(),
          criteriaCount: aiCriteriaCount,
          levelsCount: aiType === 'checklist' ? 2 : aiLevelsCount,
          scaleStyle: aiScaleStyle,
          extraContext: aiExtraContext.trim(),
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'No se pudo generar el instrumento.');
      }

      setEditingId(null);
      setDraft({
        title: data.title,
        type: data.type,
        subject: data.subject,
        gradeLevel: data.gradeLevel,
        learningObjective: data.learningObjective,
        instructions: data.instructions,
        levels: data.levels,
        criteria: data.criteria,
        maxScore: data.maxScore,
        generatedWithAi: true,
      });
      setShowAiModal(false);
      setNotice({
        type: 'ok',
        text: 'Borrador generado con IA. Revisa o ajusta cualquier criterio antes de guardarlo en la nube.',
      });
    } catch (error) {
      setAiError(error instanceof Error ? error.message : 'Error al conectar con el generador IA.');
    } finally {
      setGeneratingAi(false);
    }
  }

  async function handleReadSystemClipboard() {
    setPasteError(null);
    setClipboardTip(null);
    if (!navigator.clipboard?.readText) {
      setClipboardTip('Tu navegador bloqueó la lectura automática. Haz clic en el recuadro y presiona Ctrl+V (o Cmd+V).');
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setClipboardTip('El portapapeles está vacío. Copia primero tu rúbrica, escala o lista de cotejo.');
      } else {
        setPasteRawText(text);
      }
    } catch {
      setClipboardTip('Permiso de lectura denegado por el navegador. Haz clic en el recuadro y presiona Ctrl+V (o Cmd+V).');
    }
  }

  function handleLoadLocalPaste() {
    if (!parsedClipboard.draft) return;
    setEditingId(null);
    setDraft(parsedClipboard.draft);
    setShowPasteModal(false);
    setPasteRawText('');
    setClipboardTip(null);
    setNotice({
      type: 'ok',
      text: 'Instrumento importado desde el portapapeles. Revisa los niveles, puntajes y criterios antes de guardarlo.',
    });
  }

  async function handleParseClipboardWithAi() {
    setPasteError(null);
    if (pasteRawText.trim().length < 10) {
      setPasteError('Pega el contenido del instrumento (mínimo 10 caracteres).');
      return;
    }

    setParsingWithAi(true);
    try {
      const response = await fetch('/api/ai/parse-instrument', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: pasteRawText.trim(),
          preferredType: pastePreferredType === 'auto' ? undefined : pastePreferredType,
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.error || 'No se pudo estructurar el instrumento.');
      }

      setEditingId(null);
      setDraft({
        title: data.title,
        type: data.type,
        subject: data.subject || '',
        gradeLevel: data.gradeLevel || '',
        learningObjective: data.learningObjective || '',
        instructions: data.instructions,
        levels: data.levels,
        criteria: data.criteria,
        maxScore: data.maxScore,
        generatedWithAi: true,
      });
      setShowPasteModal(false);
      setPasteRawText('');
      setClipboardTip(null);
      setNotice({
        type: 'ok',
        text: 'Instrumento estructurado desde el portapapeles con IA. Ajusta lo que necesites y guárdalo en la nube.',
      });
    } catch (error) {
      setPasteError(error instanceof Error ? error.message : 'Error al interpretar el texto pegado.');
    } finally {
      setParsingWithAi(false);
    }
  }

  async function handleSaveDraft(e: React.FormEvent) {
    e.preventDefault();
    if (!draft) return;

    const cleanTitle = draft.title.trim().slice(0, FIELD_LIMITS.instrumentTitle);
    if (!cleanTitle) {
      setNotice({ type: 'error', text: 'El instrumento debe tener un título.' });
      return;
    }
    if (draft.levels.length < 2 || draft.criteria.length < 1) {
      setNotice({ type: 'error', text: 'Incluye al menos 2 niveles y 1 criterio.' });
      return;
    }

    const sanitizedLevels = draft.levels.slice(0, FIELD_LIMITS.maxLevels).map((l, i) => ({
      id: l.id || `lvl_${i + 1}`,
      label: (l.label || `Nivel ${i + 1}`).trim().slice(0, 60),
      points: Number.isFinite(Number(l.points)) ? Math.max(0, Number(l.points)) : 0,
      description: (l.description || '').trim().slice(0, 240),
    }));

    const sanitizedCriteria = draft.criteria.slice(0, FIELD_LIMITS.maxCriteria).map((c, i) => {
      const descMap: Record<string, string> = {};
      sanitizedLevels.forEach((lvl) => {
        descMap[lvl.id] = (c.descriptors[lvl.id] || '').trim().slice(0, 500);
      });
      return {
        id: c.id || `crit_${i + 1}`,
        title: (c.title || `Criterio ${i + 1}`).trim().slice(0, 140),
        description: (c.description || '').trim().slice(0, 320),
        weight: Number.isFinite(Number(c.weight)) && Number(c.weight) > 0 ? Number(c.weight) : 1,
        descriptors: descMap,
      };
    });

    const computedMax = calculateMaxScore(sanitizedLevels, sanitizedCriteria);

    setSaving(true);
    setNotice(null);

    try {
      if (editingId) {
        const path = `instruments/${editingId}`;
        try {
          await updateDoc(doc(db, 'instruments', editingId), {
            title: cleanTitle,
            type: draft.type,
            subject: draft.subject.trim().slice(0, FIELD_LIMITS.subject),
            gradeLevel: draft.gradeLevel.trim().slice(0, FIELD_LIMITS.gradeLevel),
            learningObjective: draft.learningObjective.trim().slice(0, FIELD_LIMITS.learningObjective),
            instructions: draft.instructions.trim().slice(0, FIELD_LIMITS.instructions),
            maxScore: computedMax,
            levels: sanitizedLevels,
            criteria: sanitizedCriteria,
            generatedWithAi: draft.generatedWithAi,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
        setNotice({ type: 'ok', text: 'Instrumento actualizado en la nube.' });
      } else {
        const newId = generateSafeId('ins');
        const path = `instruments/${newId}`;
        try {
          await setDoc(doc(db, 'instruments', newId), {
            teacherId,
            title: cleanTitle,
            type: draft.type,
            subject: draft.subject.trim().slice(0, FIELD_LIMITS.subject),
            gradeLevel: draft.gradeLevel.trim().slice(0, FIELD_LIMITS.gradeLevel),
            learningObjective: draft.learningObjective.trim().slice(0, FIELD_LIMITS.learningObjective),
            instructions: draft.instructions.trim().slice(0, FIELD_LIMITS.instructions),
            maxScore: computedMax,
            levels: sanitizedLevels,
            criteria: sanitizedCriteria,
            generatedWithAi: draft.generatedWithAi,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
        setNotice({ type: 'ok', text: `Instrumento "${cleanTitle}" guardado en la nube.` });
      }
      setDraft(null);
      setEditingId(null);
      onInstrumentsChanged();
    } catch (error) {
      setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Error al guardar instrumento.' });
    } finally {
      setSaving(false);
    }
  }

  // Helpers de edición del borrador
  function updateDraftLevel(index: number, patch: Partial<EvaluationLevel>) {
    if (!draft) return;
    const nextLevels = draft.levels.map((l, idx) => (idx === index ? { ...l, ...patch } : l));
    setDraft({
      ...draft,
      levels: nextLevels,
      maxScore: calculateMaxScore(nextLevels, draft.criteria),
    });
  }

  function addDraftLevel() {
    if (!draft || draft.levels.length >= FIELD_LIMITS.maxLevels) return;
    const newId = `lvl_${Date.now().toString(36)}`;
    const nextLevels = [
      ...draft.levels,
      { id: newId, label: `Nivel ${draft.levels.length + 1}`, points: 0, description: '' },
    ];
    const nextCriteria = draft.criteria.map((c) => ({
      ...c,
      descriptors: { ...c.descriptors, [newId]: '' },
    }));
    setDraft({
      ...draft,
      levels: nextLevels,
      criteria: nextCriteria,
      maxScore: calculateMaxScore(nextLevels, nextCriteria),
    });
  }

  function removeDraftLevel(index: number) {
    if (!draft || draft.levels.length <= 2) return;
    const removed = draft.levels[index];
    const nextLevels = draft.levels.filter((_, idx) => idx !== index);
    const nextCriteria = draft.criteria.map((c) => {
      const nextDesc = { ...c.descriptors };
      delete nextDesc[removed.id];
      return { ...c, descriptors: nextDesc };
    });
    setDraft({
      ...draft,
      levels: nextLevels,
      criteria: nextCriteria,
      maxScore: calculateMaxScore(nextLevels, nextCriteria),
    });
  }

  function addDraftCriterion() {
    if (!draft || draft.criteria.length >= FIELD_LIMITS.maxCriteria) return;
    const newId = `crit_${Date.now().toString(36)}`;
    const descriptors: Record<string, string> = {};
    draft.levels.forEach((l) => {
      descriptors[l.id] = l.description || '';
    });
    const nextCriteria = [
      ...draft.criteria,
      {
        id: newId,
        title: `Criterio ${draft.criteria.length + 1}`,
        description: '',
        weight: 1,
        descriptors,
      },
    ];
    setDraft({
      ...draft,
      criteria: nextCriteria,
      maxScore: calculateMaxScore(draft.levels, nextCriteria),
    });
  }

  function updateDraftCriterion(index: number, patch: Partial<EvaluationCriterion>) {
    if (!draft) return;
    const nextCriteria = draft.criteria.map((c, idx) => (idx === index ? { ...c, ...patch } : c));
    setDraft({
      ...draft,
      criteria: nextCriteria,
      maxScore: calculateMaxScore(draft.levels, nextCriteria),
    });
  }

  function updateDescriptor(critIndex: number, levelId: string, text: string) {
    if (!draft) return;
    const nextCriteria = draft.criteria.map((c, idx) =>
      idx === critIndex ? { ...c, descriptors: { ...c.descriptors, [levelId]: text } } : c
    );
    setDraft({ ...draft, criteria: nextCriteria });
  }

  function moveCriterion(index: number, dir: -1 | 1) {
    if (!draft) return;
    const target = index + dir;
    if (target < 0 || target >= draft.criteria.length) return;
    const next = [...draft.criteria];
    const [item] = next.splice(index, 1);
    next.splice(target, 0, item);
    setDraft({ ...draft, criteria: next });
  }

  function removeCriterion(index: number) {
    if (!draft || draft.criteria.length <= 1) return;
    const nextCriteria = draft.criteria.filter((_, idx) => idx !== index);
    setDraft({
      ...draft,
      criteria: nextCriteria,
      maxScore: calculateMaxScore(draft.levels, nextCriteria),
    });
  }

  return (
    <div className="space-y-6">
      {!draft ? (
        <>
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl font-bold text-slate-900">Instrumentos de evaluación</h1>
              <p className="text-sm text-slate-600 mt-1">
                Crea rúbricas analíticas, escalas estimativas y listas de cotejo con inteligencia artificial o de forma manual.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => openNewManual('rubric')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <FilePlus2 className="w-4 h-4" />
                Plantilla manual
              </button>
              <button
                type="button"
                onClick={() => {
                  setPasteError(null);
                  setClipboardTip(null);
                  setShowPasteModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <ClipboardPaste className="w-4 h-4" />
                Pegar del portapapeles
              </button>
              <button
                type="button"
                onClick={() => {
                  setAiError(null);
                  setShowAiModal(true);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                Generar con IA
              </button>
            </div>
          </div>

          {notice && (
            <div
              className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between ${
                notice.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              <span>{notice.text}</span>
              <button type="button" onClick={() => setNotice(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Barra de filtros y búsqueda */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'Todos' },
                  { id: 'rubric', label: 'Rúbricas' },
                  { id: 'rating_scale', label: 'Escalas estimativas' },
                  { id: 'checklist', label: 'Listas de cotejo' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterType(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    filterType === tab.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar por título o materia..."
                className="w-full pl-9 pr-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>
          </div>

          {filteredInstruments.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
              <Sparkles className="w-8 h-8 text-blue-700 mx-auto mb-3" />
              <h2 className="font-display text-lg font-semibold text-slate-900">
                {instruments.length === 0
                  ? 'Aún no has creado instrumentos de evaluación'
                  : 'Ningún instrumento coincide con el filtro'}
              </h2>
              <p className="text-sm text-slate-600 max-w-md mx-auto mt-1 mb-6">
                {instruments.length === 0
                  ? 'Usa el generador con IA para obtener una rúbrica, escala estimativa o lista de cotejo lista en segundos.'
                  : 'Prueba cambiando la pestaña de tipo o limpiando el texto de búsqueda.'}
              </p>
              {instruments.length === 0 && (
                <div className="flex flex-wrap justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowAiModal(true)}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4" />
                    Generar primer instrumento con IA
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPasteError(null);
                      setClipboardTip(null);
                      setShowPasteModal(true);
                    }}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                  >
                    <ClipboardPaste className="w-4 h-4" />
                    Pegar desde portapapeles
                  </button>
                  <button
                    type="button"
                    onClick={() => openNewManual('checklist')}
                    className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors cursor-pointer"
                  >
                    Crear lista de cotejo manual
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-200">
              {filteredInstruments.map((inst) => (
                <div
                  key={inst.id}
                  className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-semibold text-slate-900 truncate">
                      {inst.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
                      <span className="font-medium text-blue-700">{getInstrumentTypeLabel(inst.type)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{inst.subject || 'General'}</span>
                      {inst.gradeLevel && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{inst.gradeLevel}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{inst.criteria.length} criterios</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">Máx. {inst.maxScore} pts</span>
                      {inst.generatedWithAi && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Asistido por IA</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onCreateSessionFromInstrument(inst.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      Compartir QR
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditInstrument(inst)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDuplicateInstrument(inst)}
                      className="p-1.5 text-slate-500 hover:text-slate-900 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                      title="Duplicar"
                      aria-label={`Duplicar ${inst.title}`}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteInstrument(inst)}
                      className="p-1.5 text-slate-500 hover:text-red-700 border border-slate-200 rounded-lg transition-colors cursor-pointer"
                      title="Eliminar"
                      aria-label={`Eliminar ${inst.title}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        /* Editor Interactivo de Instrumento */
        <form onSubmit={handleSaveDraft} className="space-y-6 print-container">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
            <div>
              <button
                type="button"
                onClick={() => {
                  setDraft(null);
                  setEditingId(null);
                }}
                className="text-xs font-medium text-slate-500 hover:text-slate-900 mb-1 cursor-pointer"
              >
                ← Volver a mis instrumentos
              </button>
              <h1 className="font-display text-2xl font-bold text-slate-900">
                {editingId ? 'Editar instrumento' : 'Nuevo instrumento de evaluación'}
              </h1>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                Imprimir
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                {saving ? 'Guardando...' : 'Guardar en la nube'}
              </button>
            </div>
          </div>

          {notice && (
            <div
              className={`px-4 py-3 rounded-lg border text-sm no-print ${
                notice.type === 'ok'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : 'bg-red-50 border-red-200 text-red-800'
              }`}
            >
              {notice.text}
            </div>
          )}

          {/* Metadatos del instrumento */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
              <div className="md:col-span-6">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Título del instrumento *</label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.instrumentTitle}
                  value={draft.title}
                  onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                  placeholder="Ej. Rúbrica para exposición oral de historia"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Tipo de instrumento</label>
                <select
                  value={draft.type}
                  onChange={(e) => {
                    const nextType = e.target.value as InstrumentType;
                    const newLevels = createEmptyLevels(nextType);
                    const newCriteria = draft.criteria.map((c) => {
                      const desc: Record<string, string> = {};
                      newLevels.forEach((l) => {
                        desc[l.id] = c.descriptors[l.id] || l.description;
                      });
                      return { ...c, descriptors: desc };
                    });
                    setDraft({
                      ...draft,
                      type: nextType,
                      levels: newLevels,
                      criteria: newCriteria,
                      maxScore: calculateMaxScore(newLevels, newCriteria),
                    });
                  }}
                  className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                >
                  <option value="rubric">Rúbrica analítica</option>
                  <option value="rating_scale">Escala estimativa</option>
                  <option value="checklist">Lista de cotejo</option>
                </select>
              </div>
              <div className="md:col-span-3">
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Puntaje máximo</label>
                <div className="px-3.5 py-2 text-sm font-mono tabular-nums font-semibold bg-slate-50 border border-slate-200 rounded-lg text-slate-900">
                  {calculateMaxScore(draft.levels, draft.criteria)} pts
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Asignatura</label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.subject}
                  value={draft.subject}
                  onChange={(e) => setDraft({ ...draft, subject: e.target.value })}
                  placeholder="Ej. Español / Ciencias"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Nivel / Grado</label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.gradeLevel}
                  value={draft.gradeLevel}
                  onChange={(e) => setDraft({ ...draft, gradeLevel: e.target.value })}
                  placeholder="Ej. 2° de Secundaria"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Aprendizaje esperado</label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.learningObjective}
                  value={draft.learningObjective}
                  onChange={(e) => setDraft({ ...draft, learningObjective: e.target.value })}
                  placeholder="Objetivo o competencia"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Instrucciones para quien evalúa</label>
              <textarea
                rows={2}
                maxLength={FIELD_LIMITS.instructions}
                value={draft.instructions}
                onChange={(e) => setDraft({ ...draft, instructions: e.target.value })}
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
              />
            </div>
          </div>

          {/* Niveles de desempeño / escala */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  {draft.type === 'checklist'
                    ? 'Opciones de verificación'
                    : draft.type === 'rating_scale'
                      ? 'Niveles de la escala estimativa'
                      : 'Niveles de desempeño'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Define las etiquetas y el puntaje base de cada nivel.
                </p>
              </div>
              {draft.type !== 'checklist' && draft.levels.length < FIELD_LIMITS.maxLevels && (
                <button
                  type="button"
                  onClick={addDraftLevel}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-lg transition-colors no-print cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Agregar nivel
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {draft.levels.map((lvl, idx) => (
                <div key={lvl.id} className="border border-slate-200 rounded-lg p-3 space-y-2 bg-slate-50/50">
                  <div className="flex items-center justify-between gap-2">
                    <input
                      type="text"
                      value={lvl.label}
                      onChange={(e) => updateDraftLevel(idx, { label: e.target.value })}
                      className="flex-1 min-w-0 px-2.5 py-1 text-xs font-semibold bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-700"
                    />
                    <input
                      type="number"
                      min={0}
                      max={1000}
                      step="0.5"
                      value={lvl.points}
                      onChange={(e) => updateDraftLevel(idx, { points: Number(e.target.value) })}
                      className="w-16 px-2 py-1 text-xs font-mono tabular-nums text-right bg-white border border-slate-300 rounded focus:outline-none focus:border-blue-700"
                      title="Puntaje base"
                    />
                    {draft.levels.length > 2 && draft.type !== 'checklist' && (
                      <button
                        type="button"
                        onClick={() => removeDraftLevel(idx)}
                        className="text-slate-400 hover:text-red-700 no-print cursor-pointer"
                        aria-label="Eliminar nivel"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={lvl.description}
                    onChange={(e) => updateDraftLevel(idx, { description: e.target.value })}
                    placeholder="Descripción general del nivel"
                    className="w-full px-2.5 py-1 text-xs bg-white border border-slate-200 rounded focus:outline-none focus:border-blue-700"
                  />
                </div>
              ))}
            </div>
          </div>

          {/* Matriz de criterios / indicadores */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-900">
                  {draft.type === 'checklist' ? 'Indicadores verificables' : 'Criterios y descriptores'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  El puntaje de cada criterio se multiplica por su ponderación (peso).
                </p>
              </div>
              <button
                type="button"
                onClick={addDraftCriterion}
                disabled={draft.criteria.length >= FIELD_LIMITS.maxCriteria}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors no-print cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar criterio
              </button>
            </div>

            <div className="divide-y divide-slate-200">
              {draft.criteria.map((crit, cIdx) => (
                <div key={crit.id} className="py-5 first:pt-2 last:pb-0 space-y-3">
                  <div className="flex flex-col md:flex-row md:items-center gap-3">
                    <span className="font-mono tabular-nums text-xs font-semibold text-slate-400 w-6">
                      {String(cIdx + 1).padStart(2, '0')}
                    </span>
                    <input
                      type="text"
                      value={crit.title}
                      onChange={(e) => updateDraftCriterion(cIdx, { title: e.target.value })}
                      placeholder="Nombre del criterio o indicador"
                      className="flex-1 px-3 py-1.5 text-sm font-semibold border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <label className="text-xs text-slate-500">Peso:</label>
                      <input
                        type="number"
                        min={0.5}
                        max={20}
                        step={0.5}
                        value={crit.weight}
                        onChange={(e) => updateDraftCriterion(cIdx, { weight: Number(e.target.value) || 1 })}
                        className="w-16 px-2 py-1.5 text-xs font-mono tabular-nums text-right border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                      />
                      <button
                        type="button"
                        onClick={() => moveCriterion(cIdx, -1)}
                        disabled={cIdx === 0}
                        className="p-1.5 text-slate-400 hover:text-slate-800 disabled:opacity-30 no-print cursor-pointer"
                        aria-label="Subir criterio"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => moveCriterion(cIdx, 1)}
                        disabled={cIdx === draft.criteria.length - 1}
                        className="p-1.5 text-slate-400 hover:text-slate-800 disabled:opacity-30 no-print cursor-pointer"
                        aria-label="Bajar criterio"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeCriterion(cIdx)}
                        disabled={draft.criteria.length <= 1}
                        className="p-1.5 text-slate-400 hover:text-red-700 disabled:opacity-30 no-print cursor-pointer"
                        aria-label="Eliminar criterio"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="md:pl-9">
                    <input
                      type="text"
                      value={crit.description}
                      onChange={(e) => updateDraftCriterion(cIdx, { description: e.target.value })}
                      placeholder="Descripción breve o evidencia esperada (opcional)"
                      className="w-full px-3 py-1.5 text-xs text-slate-600 border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700 mb-3"
                    />

                    <div
                      className={`grid grid-cols-1 gap-3 ${
                        draft.levels.length === 2
                          ? 'md:grid-cols-2'
                          : draft.levels.length === 3
                            ? 'md:grid-cols-3'
                            : 'md:grid-cols-2 lg:grid-cols-4'
                      }`}
                    >
                      {draft.levels.map((lvl) => (
                        <div key={lvl.id} className="space-y-1">
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-slate-700 truncate">{lvl.label}</span>
                            <span className="font-mono tabular-nums text-slate-500">
                              {(lvl.points * (crit.weight || 1)).toFixed(1).replace(/\.0$/, '')} pts
                            </span>
                          </div>
                          <textarea
                            rows={3}
                            value={crit.descriptors[lvl.id] ?? ''}
                            onChange={(e) => updateDescriptor(cIdx, lvl.id, e.target.value)}
                            placeholder={`Descriptor para "${lvl.label}"`}
                            className="w-full px-2.5 py-2 text-xs leading-relaxed border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700 bg-slate-50/40"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </form>
      )}

      {/* Modal generador con IA */}
      {showAiModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-blue-700" />
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Diseñar instrumento con IA
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowAiModal(false)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleGenerateWithAi} className="p-6 overflow-y-auto space-y-4 flex-1">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Tipo de instrumento</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'rubric', label: 'Rúbrica analítica' },
                      { id: 'rating_scale', label: 'Escala estimativa' },
                      { id: 'checklist', label: 'Lista de cotejo' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAiType(opt.id)}
                      className={`px-3 py-2.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                        aiType === opt.id
                          ? 'bg-blue-700 text-white border-blue-700'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Tema, producto o actividad a evaluar *
                </label>
                <input
                  type="text"
                  required
                  value={aiTopic}
                  onChange={(e) => setAiTopic(e.target.value)}
                  placeholder="Ej. Maqueta del sistema solar, ensayo argumentativo sobre cambio climático, exposición en equipo..."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Asignatura / Área</label>
                  <input
                    type="text"
                    value={aiSubject}
                    onChange={(e) => setAiSubject(e.target.value)}
                    placeholder="Ej. Biología, Lengua, Matemáticas"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Nivel educativo</label>
                  <select
                    value={aiGrade}
                    onChange={(e) => setAiGrade(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  >
                    <option value="Preescolar">Preescolar</option>
                    <option value="Primaria">Primaria</option>
                    <option value="Secundaria">Secundaria</option>
                    <option value="Bachillerato / Preparatoria">Bachillerato / Preparatoria</option>
                    <option value="Universidad / Educación Superior">Universidad / Educación Superior</option>
                    <option value="Formación Profesional">Formación Profesional</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Aprendizaje esperado o competencia (opcional)
                </label>
                <input
                  type="text"
                  value={aiObjective}
                  onChange={(e) => setAiObjective(e.target.value)}
                  placeholder="Ej. Argumenta con base en evidencias científicas y comunica con claridad"
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Criterios / indicadores
                  </label>
                  <input
                    type="number"
                    min={2}
                    max={12}
                    value={aiCriteriaCount}
                    onChange={(e) => setAiCriteriaCount(Number(e.target.value))}
                    className="w-full px-3.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>

                {aiType !== 'checklist' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Cantidad de niveles</label>
                    <select
                      value={aiLevelsCount}
                      onChange={(e) => setAiLevelsCount(Number(e.target.value))}
                      className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                    >
                      <option value={3}>3 niveles</option>
                      <option value={4}>4 niveles</option>
                      <option value={5}>5 niveles</option>
                    </select>
                  </div>
                )}

                {aiType === 'rating_scale' && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Tipo de escala</label>
                    <select
                      value={aiScaleStyle}
                      onChange={(e) => setAiScaleStyle(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                    >
                      <option value="quality">De calidad (Excelente...)</option>
                      <option value="frequency">De frecuencia (Siempre...)</option>
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Indicaciones adicionales para la IA (opcional)
                </label>
                <textarea
                  rows={2}
                  value={aiExtraContext}
                  onChange={(e) => setAiExtraContext(e.target.value)}
                  placeholder="Ej. Enfocarse en coevaluación entre compañeros de equipo, incluir un criterio sobre uso de fuentes..."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                />
              </div>

              {aiError && (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                  {aiError}
                </p>
              )}

              <div className="pt-2 flex items-center justify-end gap-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowAiModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={generatingAi}
                  className="inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                >
                  <Sparkles className="w-4 h-4" />
                  {generatingAi ? 'Diseñando instrumento...' : 'Generar instrumento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal pegar instrumento desde el portapapeles */}
      {showPasteModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ClipboardPaste className="w-5 h-5 text-blue-700" />
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Pegar instrumento desde el portapapeles
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowPasteModal(false)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 flex-1">
              <p className="text-xs text-slate-600">
                Copia una tabla desde Excel, Google Sheets o Word, una tabla Markdown o una lista de indicadores y pégala aquí. Puedes cargarla al instante o usar IA si es texto libre.
              </p>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-slate-700 shrink-0">Tipo esperado:</label>
                  <select
                    value={pastePreferredType}
                    onChange={(e) => setPastePreferredType(e.target.value as 'auto' | InstrumentType)}
                    className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  >
                    <option value="auto">Detectar automáticamente</option>
                    <option value="rubric">Rúbrica analítica</option>
                    <option value="rating_scale">Escala estimativa</option>
                    <option value="checklist">Lista de cotejo</option>
                  </select>
                </div>

                <button
                  type="button"
                  onClick={handleReadSystemClipboard}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg transition-colors self-start sm:self-auto cursor-pointer"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  Leer portapapeles del sistema
                </button>
              </div>

              {clipboardTip && (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3.5 py-2">
                  {clipboardTip}
                </p>
              )}

              <div>
                <textarea
                  rows={8}
                  value={pasteRawText}
                  onChange={(e) => {
                    setPasteRawText(e.target.value);
                    setPasteError(null);
                  }}
                  placeholder={
                    'Ejemplo de tabla (Excel / Word):\nCriterio\tDestacado (4)\tCompetente (3)\tEn proceso (2)\nClaridad\tExpone con total fluidez\tExpone con orden\tPresenta dudas frecuentes\n\nO una lista simple:\n1. Entrega el trabajo en tiempo y forma\n2. Incluye referencias bibliográficas'
                  }
                  className="w-full px-3.5 py-2.5 text-xs font-mono leading-relaxed border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>

              {pasteRawText.trim().length > 0 && (
                <div className="border border-slate-200 rounded-lg p-4 bg-slate-50/70 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900">
                      {parsedClipboard.draft
                        ? parsedClipboard.detectedFormat === 'table'
                          ? `Tabla detectada · ${getInstrumentTypeLabel(parsedClipboard.draft.type)}`
                          : `Lista de indicadores detectada · ${getInstrumentTypeLabel(parsedClipboard.draft.type)}`
                        : 'Texto libre detectado'}
                    </span>
                    {parsedClipboard.draft && (
                      <span className="text-xs font-mono tabular-nums text-slate-500">
                        {parsedClipboard.draft.levels.length} niveles · {parsedClipboard.draft.criteria.length} criterios · Máx. {parsedClipboard.draft.maxScore} pts
                      </span>
                    )}
                  </div>

                  {parsedClipboard.draft ? (
                    <div className="space-y-1.5 text-xs text-slate-600">
                      <p>
                        <span className="font-medium text-slate-800">Niveles:</span>{' '}
                        {parsedClipboard.draft.levels.map((l) => `${l.label} (${l.points})`).join(' · ')}
                      </p>
                      <p className="truncate">
                        <span className="font-medium text-slate-800">Primeros criterios:</span>{' '}
                        {parsedClipboard.draft.criteria
                          .slice(0, 3)
                          .map((c) => c.title)
                          .join(' · ')}
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-600">
                      No se detectó una tabla ni lista simple automática. Usa el botón &ldquo;Estructurar con IA&rdquo; para convertir este texto en un instrumento listo para editar.
                    </p>
                  )}
                </div>
              )}

              {pasteError && (
                <p className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                  {pasteError}
                </p>
              )}

              <div className="pt-3 flex flex-wrap items-center justify-end gap-2.5 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowPasteModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={parsingWithAi || pasteRawText.trim().length < 10}
                  onClick={handleParseClipboardWithAi}
                  className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg transition-colors disabled:opacity-50 cursor-pointer ${
                    parsedClipboard.draft
                      ? 'text-blue-700 bg-blue-50 hover:bg-blue-100'
                      : 'text-white bg-blue-700 hover:bg-blue-800'
                  }`}
                >
                  <Sparkles className="w-4 h-4" />
                  {parsingWithAi ? 'Estructurando con IA...' : 'Estructurar con IA'}
                </button>
                {parsedClipboard.draft && (
                  <button
                    type="button"
                    onClick={handleLoadLocalPaste}
                    className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
                  >
                    Cargar en el editor
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
