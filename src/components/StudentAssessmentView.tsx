import { useEffect, useMemo, useState } from 'react';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { ArrowLeft, CheckCircle2, Lock, RotateCcw, Send } from 'lucide-react';
import { db, generateSafeId } from '../firebase';
import {
  calculateSubmissionTotals,
  type CriterionSelection,
  type EvaluationSession,
  type EvaluationType,
  FIELD_LIMITS,
  getEnabledModes,
  getInstrumentTypeLabel,
  getSessionModeLabel,
} from '../types';

interface StudentAssessmentViewProps {
  sessionId: string;
  currentTeacherUid?: string | null;
  onExitToTeacherPortal: () => void;
}

export function StudentAssessmentView({
  sessionId,
  currentTeacherUid,
  onExitToTeacherPortal,
}: StudentAssessmentViewProps) {
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<EvaluationSession | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [evalType, setEvalType] = useState<EvaluationType>('self');
  const [evaluatorId, setEvaluatorId] = useState('');
  const [targetStudentId, setTargetStudentId] = useState('');
  const [pinAttempt, setPinAttempt] = useState('');
  const [studentFilter, setStudentFilter] = useState('');
  const [selections, setSelections] = useState<Record<string, CriterionSelection>>({});
  const [comment, setComment] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submittedSummary, setSubmittedSummary] = useState<{
    targetName: string;
    totalScore: number;
    maxScore: number;
    percentage: number;
    evaluationType: EvaluationType;
  } | null>(null);

  useEffect(() => {
    async function loadSession() {
      setLoading(true);
      setLoadError(null);
      try {
        const snap = await getDoc(doc(db, 'sessions', sessionId));
        if (!snap.exists()) {
          setLoadError('No se encontró esta sesión de evaluación. Verifica el código QR con tu docente.');
          setSession(null);
          return;
        }
        const data = { id: snap.id, ...(snap.data() as Omit<EvaluationSession, 'id'>) };
        if (!data.isActive) {
          setLoadError('Esta sesión de evaluación ya fue cerrada por el docente.');
          setSession(null);
          return;
        }
        setSession(data);
        const enabled = getEnabledModes(data.mode);
        if (enabled.self) {
          setEvalType('self');
        } else if (enabled.peer) {
          setEvalType('peer');
        } else {
          setEvalType('teacher');
        }
      } catch (error) {
        console.error('Error cargando sesión QR:', error);
        setLoadError('Esta sesión no está disponible o fue cerrada.');
      } finally {
        setLoading(false);
      }
    }
    loadSession();
  }, [sessionId]);

  const filteredRoster = useMemo(() => {
    if (!session) return [];
    const term = studentFilter.trim().toLowerCase();
    if (!term) return session.rosterSnapshot;
    return session.rosterSnapshot.filter(
      (s) => s.fullName.toLowerCase().includes(term) || s.code.toLowerCase().includes(term)
    );
  }, [session, studentFilter]);

  const effectiveTargetId = evalType === 'self' ? evaluatorId : targetStudentId;

  const totals = useMemo(() => {
    if (!session) return { totalScore: 0, maxScore: 0, percentage: 0 };
    return calculateSubmissionTotals(
      session.instrumentSnapshot.criteria,
      session.instrumentSnapshot.levels,
      selections
    );
  }, [session, selections]);

  const answeredCount = session
    ? session.instrumentSnapshot.criteria.filter((c) => Boolean(selections[c.id])).length
    : 0;
  const totalCriteria = session?.instrumentSnapshot.criteria.length ?? 0;

  function handleSelectCriterion(criterionId: string, levelId: string, levelLabel: string, points: number) {
    setSelections((prev) => ({
      ...prev,
      [criterionId]: { levelId, levelLabel, points },
    }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!session) return;
    setSubmitError(null);

    const evaluatorStudent = session.rosterSnapshot.find((s) => s.id === evaluatorId);
    const targetStudent = session.rosterSnapshot.find((s) => s.id === effectiveTargetId);

    if (evalType === 'teacher') {
      if (!currentTeacherUid || currentTeacherUid !== session.teacherId) {
        setSubmitError('Solo el docente propietario autenticado puede enviar una evaluación docente.');
        return;
      }
      if (!targetStudent) {
        setSubmitError('Selecciona al alumno que vas a evaluar.');
        return;
      }
    } else {
      if (!evaluatorStudent) {
        setSubmitError('Selecciona tu nombre de la lista del grupo.');
        return;
      }
      if (!targetStudent) {
        setSubmitError('Selecciona al compañero que vas a evaluar.');
        return;
      }
      if (evalType === 'peer' && evaluatorStudent.id === targetStudent.id) {
        setSubmitError('En coevaluación debes elegir a un compañero distinto a ti.');
        return;
      }
    }

    if (session.requireAccessPin && evalType !== 'teacher' && !pinAttempt.trim()) {
      setSubmitError('Ingresa el PIN de acceso proporcionado por tu docente.');
      return;
    }

    if (answeredCount < totalCriteria) {
      setSubmitError(`Faltan ${totalCriteria - answeredCount} criterios por responder.`);
      return;
    }

    setSubmitting(true);
    const submissionId = generateSafeId('sub', 20);
    try {
      await setDoc(doc(db, 'sessions', session.id, 'submissions', submissionId), {
        sessionId: session.id,
        teacherId: session.teacherId,
        evaluationType: evalType,
        evaluatorId: evalType === 'teacher' ? currentTeacherUid! : evaluatorStudent!.id,
        evaluatorName:
          evalType === 'teacher'
            ? 'Docente'
            : evaluatorStudent!.fullName.slice(0, FIELD_LIMITS.studentName),
        targetStudentId: targetStudent.id,
        targetStudentName: targetStudent.fullName.slice(0, FIELD_LIMITS.studentName),
        selections,
        totalScore: totals.totalScore,
        maxScore: totals.maxScore,
        percentage: totals.percentage,
        comment: session.allowComments ? comment.trim().slice(0, FIELD_LIMITS.comment) : '',
        accessPinAttempt: session.requireAccessPin ? pinAttempt.trim().slice(0, FIELD_LIMITS.pinMax) : '',
        createdAt: serverTimestamp(),
      });

      setSubmittedSummary({
        targetName: targetStudent.fullName,
        totalScore: totals.totalScore,
        maxScore: totals.maxScore,
        percentage: totals.percentage,
        evaluationType: evalType,
      });
    } catch (error) {
      console.error('Error enviando evaluación:', error);
      const msg = error instanceof Error ? error.message : '';
      if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('insufficient')) {
        setSubmitError(
          session.requireAccessPin
            ? 'No se pudo registrar la evaluación. Verifica que el PIN del aula sea correcto y que la sesión siga abierta.'
            : 'No se pudo registrar la evaluación porque la sesión fue cerrada o los datos no son válidos.'
        );
      } else {
        setSubmitError('Error de conexión al guardar en la nube. Intenta nuevamente.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function handleEvaluateAnother() {
    setSubmittedSummary(null);
    setTargetStudentId('');
    setSelections({});
    setComment('');
    setSubmitError(null);
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-8 text-center">
          <p className="text-sm font-medium text-slate-700">Cargando instrumento de evaluación...</p>
        </div>
      </div>
    );
  }

  if (loadError || !session) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4">
          <h1 className="font-display text-xl font-bold text-slate-900">Sesión no disponible</h1>
          <p className="text-sm text-slate-600">{loadError}</p>
          <button
            type="button"
            onClick={onExitToTeacherPortal}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            Ir al portal principal
          </button>
        </div>
      </div>
    );
  }

  if (submittedSummary) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-8 space-y-6 text-center">
          <CheckCircle2 className="w-12 h-12 text-emerald-700 mx-auto" />
          <div>
            <h1 className="font-display text-2xl font-bold text-slate-900">Evaluación enviada en la nube</h1>
            <p className="text-sm text-slate-600 mt-2">
              Se registró la{' '}
              <span className="font-medium text-slate-900">
                {submittedSummary.evaluationType === 'self'
                  ? 'autoevaluación'
                  : submittedSummary.evaluationType === 'peer'
                    ? 'coevaluación'
                    : 'evaluación docente'}
              </span>{' '}
              de <span className="font-semibold text-slate-900">{submittedSummary.targetName}</span>.
            </p>
          </div>

          <div className="py-4 px-6 bg-slate-50 border border-slate-200 rounded-lg flex items-center justify-around">
            <div>
              <p className="text-xs text-slate-500">Puntaje obtenido</p>
              <p className="font-mono tabular-nums text-xl font-bold text-slate-900 mt-0.5">
                {submittedSummary.totalScore} / {submittedSummary.maxScore}
              </p>
            </div>
            <div className="h-8 w-px bg-slate-200" />
            <div>
              <p className="text-xs text-slate-500">Porcentaje</p>
              <p className="font-mono tabular-nums text-xl font-bold text-blue-700 mt-0.5">
                {submittedSummary.percentage}%
              </p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
            {(getEnabledModes(session.mode).peer || submittedSummary.evaluationType === 'teacher') && (
              <button
                type="button"
                onClick={handleEvaluateAnother}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                {submittedSummary.evaluationType === 'teacher'
                  ? 'Evaluar a otro alumno'
                  : 'Evaluar a otro compañero'}
              </button>
            )}
            <button
              type="button"
              onClick={onExitToTeacherPortal}
              className="w-full sm:w-auto px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 border border-slate-300 rounded-lg cursor-pointer"
            >
              Salir de la sesión
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-slate-900 pb-16">
      <header className="bg-white border-b border-slate-200">
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <span className="font-display text-sm font-bold text-blue-700">EvalúaIA</span>
            <h1 className="font-display text-lg sm:text-xl font-bold text-slate-900 truncate mt-0.5">
              {session.title}
            </h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {[
                session.groupName,
                getInstrumentTypeLabel(session.instrumentSnapshot.type),
                getSessionModeLabel(session.mode),
              ].join(' · ')}
            </p>
          </div>
          <button
            type="button"
            onClick={onExitToTeacherPortal}
            className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Portal docente
          </button>
        </div>
      </header>

      <main className="max-w-3xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {(() => {
          const enabled = getEnabledModes(session.mode);
          const isOwnerTeacher = Boolean(currentTeacherUid && currentTeacherUid === session.teacherId);
          if (!enabled.self && !enabled.peer && !isOwnerTeacher) {
            return (
              <section className="bg-white border border-slate-200 rounded-xl p-6 text-center space-y-3">
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Sesión exclusiva de heteroevaluación docente
                </h2>
                <p className="text-sm text-slate-600">
                  Esta evaluación está configurada para ser aplicada únicamente por el docente titular desde el portal.
                </p>
                <button
                  type="button"
                  onClick={onExitToTeacherPortal}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Ir al portal docente
                </button>
              </section>
            );
          }

          const availableOptions: Array<{ id: EvaluationType; label: string }> = [];
          if (enabled.self) availableOptions.push({ id: 'self', label: 'Autoevaluación (Me evalúo)' });
          if (enabled.peer) availableOptions.push({ id: 'peer', label: 'Coevaluación (Evalúo a un compañero)' });
          if (isOwnerTeacher) availableOptions.push({ id: 'teacher', label: 'Heteroevaluación (Docente)' });

          return (
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Paso 1: Identificación y modalidad */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
            {availableOptions.length > 1 && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-2">
                    ¿Qué tipo de evaluación vas a realizar?
                  </label>
                  <div
                    className={`grid grid-cols-1 gap-2 ${
                      availableOptions.length === 2 ? 'sm:grid-cols-2' : 'sm:grid-cols-3'
                    }`}
                  >
                    {availableOptions.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setEvalType(opt.id);
                          if (opt.id === 'self') setTargetStudentId('');
                        }}
                        className={`min-h-[44px] px-3 py-2 text-xs sm:text-sm font-medium rounded-lg border transition-colors cursor-pointer ${
                          evalType === opt.id
                            ? 'bg-blue-700 text-white border-blue-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
            )}

            {session.rosterSnapshot.length > 10 && (
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">
                  Filtrar lista de alumnos por nombre
                </label>
                <input
                  type="text"
                  value={studentFilter}
                  onChange={(e) => setStudentFilter(e.target.value)}
                  placeholder="Escribe tu apellido o nombre para encontrarte rápido..."
                  className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                />
              </div>
            )}

            <div className={`grid grid-cols-1 ${evalType === 'peer' ? 'sm:grid-cols-2' : ''} gap-4`}>
              {evalType !== 'teacher' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    {evalType === 'self' ? 'Selecciona tu nombre *' : '¿Quién eres? (Evaluador) *'}
                  </label>
                  <select
                    required
                    value={evaluatorId}
                    onChange={(e) => {
                      setEvaluatorId(e.target.value);
                      if (targetStudentId === e.target.value) setTargetStudentId('');
                    }}
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  >
                    <option value="">Selecciona tu nombre...</option>
                    {filteredRoster.map((stu) => (
                      <option key={stu.id} value={stu.id}>
                        {stu.fullName}
                        {stu.code ? ` (${stu.code})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(evalType === 'peer' || evalType === 'teacher') && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    ¿A quién estás evaluando? *
                  </label>
                  <select
                    required
                    value={targetStudentId}
                    onChange={(e) => setTargetStudentId(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  >
                    <option value="">Selecciona al estudiante...</option>
                    {filteredRoster
                      .filter((s) => evalType !== 'peer' || s.id !== evaluatorId)
                      .map((stu) => (
                        <option key={stu.id} value={stu.id}>
                          {stu.fullName}
                          {stu.code ? ` (${stu.code})` : ''}
                        </option>
                      ))}
                  </select>
                </div>
              )}
            </div>

            {session.requireAccessPin && evalType !== 'teacher' && (
              <div className="max-w-xs">
                <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 mb-1.5">
                  <Lock className="w-3.5 h-3.5 text-slate-500" />
                  PIN de aula *
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.pinMax}
                  value={pinAttempt}
                  onChange={(e) => setPinAttempt(e.target.value)}
                  placeholder="Ingresa el PIN proyectado"
                  className="w-full min-h-[44px] px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                />
              </div>
            )}

            {session.instrumentSnapshot.instructions && (
              <p className="text-sm text-slate-600 pt-2 border-t border-slate-100">
                {session.instrumentSnapshot.instructions}
              </p>
            )}
          </section>

          {/* Paso 2: Criterios interactivos */}
          <section className="space-y-4">
            <div className="flex items-center justify-between text-xs text-slate-600 px-1">
              <span className="font-mono tabular-nums font-medium">
                Progreso: {answeredCount} de {totalCriteria} criterios
              </span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                Puntaje parcial: {totals.totalScore} / {totals.maxScore} pts ({totals.percentage}%)
              </span>
            </div>

            {session.instrumentSnapshot.criteria.map((crit, cIdx) => {
              const selected = selections[crit.id];
              const isChecklist = session.instrumentSnapshot.type === 'checklist';

              return (
                <div key={crit.id} className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h2 className="font-display text-base font-semibold text-slate-900">
                        {String(cIdx + 1).padStart(2, '0')}. {crit.title}
                      </h2>
                      {crit.description && (
                        <p className="text-xs sm:text-sm text-slate-600 mt-1">{crit.description}</p>
                      )}
                    </div>
                    {crit.weight !== 1 && (
                      <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                        Peso ×{crit.weight}
                      </span>
                    )}
                  </div>

                  <div
                    className={`grid grid-cols-1 gap-2.5 ${
                      isChecklist
                        ? 'sm:grid-cols-2'
                        : session.instrumentSnapshot.levels.length === 3
                          ? 'sm:grid-cols-3'
                          : 'sm:grid-cols-2'
                    }`}
                  >
                    {session.instrumentSnapshot.levels.map((lvl) => {
                      const isSelected = selected?.levelId === lvl.id;
                      const descriptorText = crit.descriptors?.[lvl.id] || lvl.description;
                      const weightedPoints = Number((lvl.points * (crit.weight || 1)).toFixed(1));

                      return (
                        <button
                          key={lvl.id}
                          type="button"
                          onClick={() => handleSelectCriterion(crit.id, lvl.id, lvl.label, lvl.points)}
                          className={`min-h-[48px] text-left p-3.5 rounded-lg border transition-colors cursor-pointer flex flex-col justify-between gap-1.5 ${
                            isSelected
                              ? 'bg-blue-50/70 border-blue-700 ring-1 ring-blue-700'
                              : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span
                              className={`text-sm font-semibold ${
                                isSelected ? 'text-blue-900' : 'text-slate-900'
                              }`}
                            >
                              {lvl.label}
                            </span>
                            <span
                              className={`font-mono tabular-nums text-xs font-medium ${
                                isSelected ? 'text-blue-700' : 'text-slate-500'
                              }`}
                            >
                              {weightedPoints} pts
                            </span>
                          </div>
                          {descriptorText && (
                            <p className="text-xs text-slate-600 leading-relaxed">{descriptorText}</p>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </section>

          {/* Comentarios opcionales */}
          {session.allowComments && (
            <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-2">
              <label className="block text-sm font-semibold text-slate-900">
                {evalType === 'self'
                  ? 'Reflexión personal (opcional)'
                  : 'Retroalimentación constructiva para tu compañero (opcional)'}
              </label>
              <textarea
                rows={3}
                maxLength={FIELD_LIMITS.comment}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
                placeholder="Destaca fortalezas y sugiere un aspecto concreto para mejorar..."
                className="w-full px-3.5 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
              />
            </section>
          )}

          {submitError && (
            <div className="px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800" role="alert">
              {submitError}
            </div>
          )}

          <div className="flex items-center justify-between gap-4 pt-2">
            <span className="text-xs text-slate-500">
              Se guardará de forma segura en la nube para tu docente.
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 min-h-[44px] px-6 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-4 h-4" />
              {submitting ? 'Enviando...' : 'Enviar evaluación'}
            </button>
          </div>
        </form>
          );
        })()}
      </main>
    </div>
  );
}
