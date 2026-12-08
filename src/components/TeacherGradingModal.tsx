import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { ArrowRight, CheckCircle2, ClipboardCheck, Search, X } from 'lucide-react';
import { db, generateSafeId, handleFirestoreError, OperationType } from '../firebase';
import {
  calculateSubmissionTotals,
  type CriterionSelection,
  type EvaluationSession,
  type EvaluationSubmission,
  FIELD_LIMITS,
  getInstrumentTypeLabel,
} from '../types';

interface TeacherGradingModalProps {
  session: EvaluationSession;
  teacherId: string;
  initialStudentId?: string | null;
  onClose: () => void;
}

export function TeacherGradingModal({
  session,
  teacherId,
  initialStudentId,
  onClose,
}: TeacherGradingModalProps) {
  const [teacherSubs, setTeacherSubs] = useState<EvaluationSubmission[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    initialStudentId || session.rosterSnapshot[0]?.id || ''
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [selections, setSelections] = useState<Record<string, CriterionSelection>>({});
  const [comment, setComment] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    const path = `sessions/${session.id}/submissions`;
    const q = query(
      collection(db, 'sessions', session.id, 'submissions'),
      where('teacherId', '==', teacherId),
      limit(200)
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<EvaluationSubmission, 'id'>) }))
          .filter((s) => s.evaluationType === 'teacher');
        setTeacherSubs(list);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );
    return unsubscribe;
  }, [session.id, teacherId]);

  const gradedByStudent = useMemo(() => {
    const map = new Map<string, EvaluationSubmission>();
    teacherSubs.forEach((sub) => {
      map.set(sub.targetStudentId, sub);
    });
    return map;
  }, [teacherSubs]);

  const filteredRoster = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return session.rosterSnapshot;
    return session.rosterSnapshot.filter(
      (s) => s.fullName.toLowerCase().includes(term) || s.code.toLowerCase().includes(term)
    );
  }, [session.rosterSnapshot, searchTerm]);

  const currentStudent = useMemo(
    () => session.rosterSnapshot.find((s) => s.id === selectedStudentId) ?? null,
    [session.rosterSnapshot, selectedStudentId]
  );

  // Precargar si el docente cambia de alumno y ya existía calificación previa (solo para visualizar/referencia)
  useEffect(() => {
    setFeedback(null);
    const existing = selectedStudentId ? gradedByStudent.get(selectedStudentId) : undefined;
    if (existing) {
      setSelections(existing.selections || {});
      setComment(existing.comment || '');
    } else {
      setSelections({});
      setComment('');
    }
  }, [selectedStudentId, gradedByStudent]);

  const totals = useMemo(() => {
    return calculateSubmissionTotals(
      session.instrumentSnapshot.criteria,
      session.instrumentSnapshot.levels,
      selections
    );
  }, [session.instrumentSnapshot, selections]);

  const totalCriteria = session.instrumentSnapshot.criteria.length;
  const answeredCount = session.instrumentSnapshot.criteria.filter((c) => Boolean(selections[c.id])).length;
  const gradedCount = session.rosterSnapshot.filter((s) => gradedByStudent.has(s.id)).length;

  async function saveGrade(advanceToNext: boolean) {
    if (!currentStudent || answeredCount < totalCriteria) return;
    setSaving(true);
    setFeedback(null);

    const subId = generateSafeId('sub', 20);
    const path = `sessions/${session.id}/submissions/${subId}`;
    try {
      await setDoc(doc(db, 'sessions', session.id, 'submissions', subId), {
        sessionId: session.id,
        teacherId,
        evaluationType: 'teacher',
        evaluatorId: teacherId,
        evaluatorName: 'Docente',
        targetStudentId: currentStudent.id,
        targetStudentName: currentStudent.fullName.slice(0, FIELD_LIMITS.studentName),
        selections,
        totalScore: totals.totalScore,
        maxScore: totals.maxScore,
        percentage: totals.percentage,
        comment: comment.trim().slice(0, FIELD_LIMITS.comment),
        accessPinAttempt: '',
        createdAt: serverTimestamp(),
      });

      if (advanceToNext) {
        const nextPending = session.rosterSnapshot.find(
          (s) => s.id !== currentStudent.id && !gradedByStudent.has(s.id)
        );
        if (nextPending) {
          setSelectedStudentId(nextPending.id);
        } else {
          setFeedback(`Evaluación de ${currentStudent.fullName} guardada. Todos los alumnos están evaluados.`);
        }
      } else {
        setFeedback(`Evaluación de ${currentStudent.fullName} guardada en la nube.`);
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-6">
      <div className="bg-white border border-slate-200 rounded-xl max-w-6xl w-full h-[90vh] flex flex-col overflow-hidden">
        {/* Encabezado */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-blue-700 text-xs font-semibold">
              <ClipboardCheck className="w-4 h-4" />
              <span>Heteroevaluación docente</span>
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 truncate mt-0.5">
              {session.title}
            </h2>
            <p className="text-xs text-slate-500">
              {[
                session.groupName,
                getInstrumentTypeLabel(session.instrumentSnapshot.type),
                `Evaluados: ${gradedCount} de ${session.rosterSnapshot.length}`,
              ].join(' · ')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg cursor-pointer"
            aria-label="Cerrar evaluador docente"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
          {/* Lista lateral de alumnos */}
          <aside className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col overflow-hidden bg-slate-50/50 max-h-56 lg:max-h-none">
            <div className="p-3 border-b border-slate-200 bg-white">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Buscar alumno..."
                  className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                />
              </div>
            </div>
            <div className="flex-1 overflow-y-auto divide-y divide-slate-200">
              {filteredRoster.map((stu) => {
                const isSelected = stu.id === selectedStudentId;
                const graded = gradedByStudent.get(stu.id);
                return (
                  <button
                    key={stu.id}
                    type="button"
                    onClick={() => setSelectedStudentId(stu.id)}
                    className={`w-full text-left px-4 py-3 flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected ? 'bg-blue-50' : 'hover:bg-white'
                    }`}
                  >
                    <div className="min-w-0">
                      <p
                        className={`text-sm font-medium truncate ${
                          isSelected ? 'text-blue-900 font-semibold' : 'text-slate-900'
                        }`}
                      >
                        {stu.fullName}
                      </p>
                      {stu.code && <p className="text-xs font-mono text-slate-400">{stu.code}</p>}
                    </div>
                    {graded ? (
                      <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums font-semibold text-emerald-700 shrink-0">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        {graded.percentage}%
                      </span>
                    ) : (
                      <span className="text-xs text-slate-400 shrink-0">Pendiente</span>
                    )}
                  </button>
                );
              })}
            </div>
          </aside>

          {/* Zona de evaluación */}
          <div className="lg:col-span-8 flex flex-col overflow-hidden">
            {currentStudent ? (
              <>
                <div className="px-6 py-3.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-xs text-slate-500">Evaluando a:</p>
                    <h3 className="font-display text-base font-bold text-slate-900">
                      {currentStudent.fullName}
                    </h3>
                  </div>
                  <div className="text-right">
                    <p className="font-mono tabular-nums text-sm font-bold text-blue-700">
                      {totals.totalScore} / {totals.maxScore} pts ({totals.percentage}%)
                    </p>
                    <p className="text-xs font-mono tabular-nums text-slate-500">
                      {answeredCount} de {totalCriteria} criterios
                    </p>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto p-6 space-y-5">
                  {feedback && (
                    <div className="px-4 py-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800">
                      {feedback}
                    </div>
                  )}

                  {session.instrumentSnapshot.criteria.map((crit, cIdx) => {
                    const selected = selections[crit.id];
                    const isChecklist = session.instrumentSnapshot.type === 'checklist';

                    return (
                      <div key={crit.id} className="border border-slate-200 rounded-xl p-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <h4 className="text-sm font-semibold text-slate-900">
                              {String(cIdx + 1).padStart(2, '0')}. {crit.title}
                            </h4>
                            {crit.description && (
                              <p className="text-xs text-slate-500 mt-0.5">{crit.description}</p>
                            )}
                          </div>
                          {crit.weight !== 1 && (
                            <span className="text-xs font-mono tabular-nums text-slate-500 shrink-0">
                              Peso ×{crit.weight}
                            </span>
                          )}
                        </div>

                        <div
                          className={`grid grid-cols-1 gap-2 ${
                            isChecklist
                              ? 'sm:grid-cols-2'
                              : session.instrumentSnapshot.levels.length === 3
                                ? 'sm:grid-cols-3'
                                : 'sm:grid-cols-2 lg:grid-cols-4'
                          }`}
                        >
                          {session.instrumentSnapshot.levels.map((lvl) => {
                            const active = selected?.levelId === lvl.id;
                            const desc = crit.descriptors?.[lvl.id] || lvl.description;
                            const weightedPts = Number((lvl.points * (crit.weight || 1)).toFixed(1));
                            return (
                              <button
                                key={lvl.id}
                                type="button"
                                onClick={() =>
                                  setSelections((prev) => ({
                                    ...prev,
                                    [crit.id]: {
                                      levelId: lvl.id,
                                      levelLabel: lvl.label,
                                      points: lvl.points,
                                    },
                                  }))
                                }
                                className={`text-left p-3 rounded-lg border transition-colors cursor-pointer flex flex-col justify-between gap-1 ${
                                  active
                                    ? 'bg-blue-50/80 border-blue-700 ring-1 ring-blue-700'
                                    : 'bg-white border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-1 w-full">
                                  <span
                                    className={`text-xs font-semibold ${
                                      active ? 'text-blue-900' : 'text-slate-900'
                                    }`}
                                  >
                                    {lvl.label}
                                  </span>
                                  <span className="font-mono tabular-nums text-xs text-slate-500">
                                    {weightedPts}
                                  </span>
                                </div>
                                {desc && (
                                  <p className="text-[11px] text-slate-600 leading-snug">{desc}</p>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}

                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Retroalimentación del docente (opcional)
                    </label>
                    <textarea
                      rows={2}
                      maxLength={FIELD_LIMITS.comment}
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="Observaciones o sugerencias para el alumno..."
                      className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                    />
                  </div>
                </div>

                <div className="px-6 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={onClose}
                    className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200/70 rounded-lg cursor-pointer"
                  >
                    Cerrar
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={saving || answeredCount < totalCriteria}
                      onClick={() => saveGrade(false)}
                      className="px-4 py-2 text-sm font-medium text-slate-800 bg-white hover:bg-slate-100 disabled:opacity-50 border border-slate-300 rounded-lg cursor-pointer"
                    >
                      {saving ? 'Guardando...' : 'Guardar'}
                    </button>
                    <button
                      type="button"
                      disabled={saving || answeredCount < totalCriteria}
                      onClick={() => saveGrade(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg cursor-pointer"
                    >
                      Guardar y siguiente pendiente
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center p-8 text-sm text-slate-500">
                Selecciona un alumno de la lista para comenzar.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
