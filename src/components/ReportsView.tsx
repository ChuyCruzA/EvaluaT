import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  BarChart3,
  ClipboardCheck,
  Download,
  Eye,
  Printer,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  type AiReportInsights,
  type EvaluationSession,
  type EvaluationSubmission,
  getEvaluationTypeLabel,
  getInstrumentTypeLabel,
  getSessionModeLabel,
  type RosterStudent,
} from '../types';
import { TeacherGradingModal } from './TeacherGradingModal';

interface ReportsViewProps {
  teacherId: string;
  sessions: EvaluationSession[];
  initialSessionId?: string | null;
}

interface StudentReportRow {
  student: RosterStudent;
  selfAvg: number | null;
  peerAvg: number | null;
  peerCount: number;
  teacherAvg: number | null;
  combinedAvg: number | null;
  gapSelfMinusPeer: number | null;
  submissions: EvaluationSubmission[];
}

export function ReportsView({ teacherId, sessions, initialSessionId }: ReportsViewProps) {
  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    initialSessionId || sessions[0]?.id || ''
  );
  const [submissions, setSubmissions] = useState<EvaluationSubmission[]>([]);
  const [loadingSubmissions, setLoadingSubmissions] = useState(false);
  const [searchStudent, setSearchStudent] = useState('');

  // Expediente individual de un alumno
  const [inspectStudentId, setInspectStudentId] = useState<string | null>(null);

  // Modal heteroevaluación docente directa dentro del reporte
  const [gradingStudentId, setGradingStudentId] = useState<string | null>(null);

  // Análisis pedagógico IA
  const [aiInsights, setAiInsights] = useState<AiReportInsights | null>(null);
  const [loadingInsights, setLoadingInsights] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);

  useEffect(() => {
    if (initialSessionId) {
      setSelectedSessionId(initialSessionId);
    }
  }, [initialSessionId]);

  useEffect(() => {
    if (!selectedSessionId && sessions.length > 0) {
      setSelectedSessionId(sessions[0].id);
    } else if (selectedSessionId && sessions.length > 0 && !sessions.some((s) => s.id === selectedSessionId)) {
      setSelectedSessionId(sessions[0].id);
    }
  }, [sessions, selectedSessionId]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) ?? null,
    [sessions, selectedSessionId]
  );

  // Escucha en tiempo real acotada por teacherId y limit(200)
  useEffect(() => {
    if (!teacherId || !selectedSessionId) {
      setSubmissions([]);
      return;
    }
    setLoadingSubmissions(true);
    setAiInsights(null);
    setInsightsError(null);
    const path = `sessions/${selectedSessionId}/submissions`;
    const q = query(
      collection(db, 'sessions', selectedSessionId, 'submissions'),
      where('teacherId', '==', teacherId),
      limit(200)
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list: EvaluationSubmission[] = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<EvaluationSubmission, 'id'>),
        }));
        setSubmissions(list);
        setLoadingSubmissions(false);
      },
      (error) => {
        setLoadingSubmissions(false);
        handleFirestoreError(error, OperationType.LIST, path);
      }
    );
    return unsubscribe;
  }, [teacherId, selectedSessionId]);

  const studentRows: StudentReportRow[] = useMemo(() => {
    if (!activeSession) return [];
    return activeSession.rosterSnapshot.map((stu) => {
      const stuSubs = submissions.filter((s) => s.targetStudentId === stu.id);
      const selfSubs = stuSubs.filter((s) => s.evaluationType === 'self');
      const peerSubs = stuSubs.filter((s) => s.evaluationType === 'peer');
      const teacherSubs = stuSubs.filter((s) => s.evaluationType === 'teacher');

      const avg = (arr: EvaluationSubmission[]) =>
        arr.length > 0
          ? Number((arr.reduce((sum, item) => sum + item.percentage, 0) / arr.length).toFixed(1))
          : null;

      const selfAvg = avg(selfSubs);
      const peerAvg = avg(peerSubs);
      const teacherAvg = avg(teacherSubs);

      const available = [selfAvg, peerAvg, teacherAvg].filter((v): v is number => v !== null);
      const combinedAvg =
        available.length > 0
          ? Number((available.reduce((a, b) => a + b, 0) / available.length).toFixed(1))
          : null;

      const gapSelfMinusPeer =
        selfAvg !== null && peerAvg !== null ? Number((selfAvg - peerAvg).toFixed(1)) : null;

      return {
        student: stu,
        selfAvg,
        peerAvg,
        peerCount: peerSubs.length,
        teacherAvg,
        combinedAvg,
        gapSelfMinusPeer,
        submissions: stuSubs,
      };
    });
  }, [activeSession, submissions]);

  const filteredRows = useMemo(() => {
    const term = searchStudent.trim().toLowerCase();
    if (!term) return studentRows;
    return studentRows.filter(
      (r) =>
        r.student.fullName.toLowerCase().includes(term) ||
        r.student.code.toLowerCase().includes(term)
    );
  }, [studentRows, searchStudent]);

  const summaryStats = useMemo(() => {
    if (!activeSession) {
      return {
        evaluatedStudents: 0,
        totalStudents: 0,
        participationPct: 0,
        groupAvgPct: 0,
        selfAvg: null as number | null,
        peerAvg: null as number | null,
        teacherAvg: null as number | null,
        selfCount: 0,
        peerCount: 0,
        teacherCount: 0,
      };
    }

    const totalStudents = activeSession.rosterSnapshot.length;
    const evaluatedStudents = studentRows.filter((r) => r.submissions.length > 0).length;
    const participationPct =
      totalStudents > 0 ? Number(((evaluatedStudents / totalStudents) * 100).toFixed(1)) : 0;

    const avgByType = (t: 'self' | 'peer' | 'teacher') => {
      const list = submissions.filter((s) => s.evaluationType === t);
      if (list.length === 0) return { avg: null as number | null, count: 0 };
      const sum = list.reduce((acc, s) => acc + s.percentage, 0);
      return { avg: Number((sum / list.length).toFixed(1)), count: list.length };
    };

    const selfStat = avgByType('self');
    const peerStat = avgByType('peer');
    const teacherStat = avgByType('teacher');

    const groupAvgPct =
      submissions.length > 0
        ? Number((submissions.reduce((a, b) => a + b.percentage, 0) / submissions.length).toFixed(1))
        : 0;

    return {
      evaluatedStudents,
      totalStudents,
      participationPct,
      groupAvgPct,
      selfAvg: selfStat.avg,
      peerAvg: peerStat.avg,
      teacherAvg: teacherStat.avg,
      selfCount: selfStat.count,
      peerCount: peerStat.count,
      teacherCount: teacherStat.count,
    };
  }, [activeSession, studentRows, submissions]);

  const criteriaBreakdown = useMemo(() => {
    if (!activeSession) return [];
    const maxPtsPerLevel = Math.max(
      ...activeSession.instrumentSnapshot.levels.map((l) => Number(l.points) || 0),
      1
    );

    return activeSession.instrumentSnapshot.criteria.map((crit) => {
      let sumPct = 0;
      let count = 0;
      submissions.forEach((sub) => {
        const sel = sub.selections?.[crit.id];
        if (sel) {
          const pct = Math.min(100, Math.max(0, (Number(sel.points) / maxPtsPerLevel) * 100));
          sumPct += pct;
          count += 1;
        }
      });
      return {
        id: crit.id,
        title: crit.title,
        averagePct: count > 0 ? Number((sumPct / count).toFixed(1)) : 0,
        responses: count,
      };
    });
  }, [activeSession, submissions]);

  const inspectedRow = useMemo(
    () => studentRows.find((r) => r.student.id === inspectStudentId) ?? null,
    [studentRows, inspectStudentId]
  );

  async function handleDeleteSubmission(sub: EvaluationSubmission) {
    if (!activeSession) return;
    const path = `sessions/${activeSession.id}/submissions/${sub.id}`;
    try {
      await deleteDoc(doc(db, 'sessions', activeSession.id, 'submissions', sub.id));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  function exportCsv() {
    if (!activeSession) return;
    const headers = [
      'Alumno',
      'Matrícula',
      'Autoevaluación (%)',
      'Coevaluación (%)',
      'N° Coevaluaciones',
      'Heteroevaluación Docente (%)',
      'Promedio Consolidado (%)',
      'Brecha Auto - Coev',
      'Comentarios recibidos',
    ];

    const escapeCsv = (val: string | number | null) => {
      const str = val === null || val === undefined ? '' : String(val);
      return `"${str.replace(/"/g, '""')}"`;
    };

    const lines = [
      headers.map(escapeCsv).join(','),
      ...studentRows.map((row) => {
        const comments = row.submissions
          .map((s) => (s.comment ? `[${getEvaluationTypeLabel(s.evaluationType)}] ${s.comment}` : ''))
          .filter(Boolean)
          .join(' | ');
        return [
          row.student.fullName,
          row.student.code || '',
          row.selfAvg ?? '',
          row.peerAvg ?? '',
          row.peerCount,
          row.teacherAvg ?? '',
          row.combinedAvg ?? '',
          row.gapSelfMinusPeer ?? '',
          comments,
        ]
          .map(escapeCsv)
          .join(',');
      }),
    ];

    const blob = new Blob(['\uFEFF' + lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reporte_${activeSession.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleGenerateAiInsights() {
    if (!activeSession) return;
    setLoadingInsights(true);
    setInsightsError(null);
    try {
      const sampleComments = submissions
        .map((s) => s.comment.trim())
        .filter(Boolean)
        .slice(0, 10);

      const response = await fetch('/api/ai/analyze-results', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionTitle: activeSession.title,
          instrumentTitle: activeSession.instrumentSnapshot.title,
          instrumentType: activeSession.instrumentSnapshot.type,
          totalStudents: summaryStats.totalStudents,
          evaluatedStudents: summaryStats.evaluatedStudents,
          averagePercentage: summaryStats.groupAvgPct,
          selfAverage: summaryStats.selfAvg,
          peerAverage: summaryStats.peerAvg,
          teacherAverage: summaryStats.teacherAvg,
          criteriaBreakdown: criteriaBreakdown.map((c) => ({
            title: c.title,
            averagePct: c.averagePct,
          })),
          sampleComments,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Error generando análisis.');
      setAiInsights(data);
    } catch (error) {
      setInsightsError(error instanceof Error ? error.message : 'No se pudo generar el análisis.');
    } finally {
      setLoadingInsights(false);
    }
  }

  if (sessions.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
        <BarChart3 className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <h2 className="font-display text-lg font-semibold text-slate-900">Aún no hay reportes disponibles</h2>
        <p className="text-sm text-slate-600 max-w-md mx-auto mt-1">
          Crea una sesión de evaluación en la pestaña "Sesiones QR" para comenzar a recopilar autoevaluaciones y coevaluaciones en línea.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 print-container">
      {/* Encabezado y selector de sesión */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Reportes de evaluación</h1>
          <p className="text-sm text-slate-600 mt-1">
            Analiza el desempeño por criterio, compara autoevaluación vs. coevaluación y registra tu heteroevaluación docente.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={selectedSessionId}
            onChange={(e) => setSelectedSessionId(e.target.value)}
            className="px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700 max-w-xs"
          >
            {sessions.map((ses) => (
              <option key={ses.id} value={ses.id}>
                {ses.title} ({ses.groupName})
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => {
              const firstPending =
                studentRows.find((r) => r.teacherAvg === null)?.student ?? activeSession?.rosterSnapshot[0];
              if (firstPending) setGradingStudentId(firstPending.id);
            }}
            disabled={!activeSession || activeSession.rosterSnapshot.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <ClipboardCheck className="w-4 h-4" />
            Heteroevaluación
          </button>

          <button
            type="button"
            onClick={exportCsv}
            disabled={!activeSession}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Exportar CSV
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Imprimir
          </button>

          <button
            type="button"
            onClick={handleGenerateAiInsights}
            disabled={loadingInsights || submissions.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            {loadingInsights ? 'Analizando...' : 'Diagnóstico IA'}
          </button>
        </div>
      </div>

      {activeSession && (
        <>
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-bold text-slate-900">{activeSession.title}</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {[
                  activeSession.groupName,
                  getInstrumentTypeLabel(activeSession.instrumentSnapshot.type),
                  getSessionModeLabel(activeSession.mode),
                  `Puntaje máximo: ${activeSession.instrumentSnapshot.maxScore} pts`,
                ].join(' · ')}
              </p>
            </div>
            <span className="text-xs font-mono tabular-nums text-slate-600">
              {submissions.length} evaluaciones recibidas
            </span>
          </div>

          {/* Tira de KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">Cobertura del grupo</p>
              <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
                {summaryStats.evaluatedStudents} / {summaryStats.totalStudents}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {summaryStats.participationPct}% con registro
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">Promedio general</p>
              <p className="font-mono tabular-nums text-2xl font-bold text-blue-700 mt-1">
                {summaryStats.groupAvgPct}%
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                Sobre {submissions.length} envíos
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">Autoevaluación vs. Coevaluación</p>
              <p className="font-mono tabular-nums text-xl font-bold text-slate-900 mt-1">
                {summaryStats.selfAvg !== null ? `${summaryStats.selfAvg}%` : '—'}
                <span className="text-slate-400 mx-1.5">/</span>
                {summaryStats.peerAvg !== null ? `${summaryStats.peerAvg}%` : '—'}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {summaryStats.selfCount} auto · {summaryStats.peerCount} coev
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs text-slate-500">Heteroevaluación (Docente)</p>
              <p className="font-mono tabular-nums text-2xl font-bold text-slate-900 mt-1">
                {summaryStats.teacherAvg !== null ? `${summaryStats.teacherAvg}%` : '—'}
              </p>
              <p className="text-xs text-slate-500 mt-1 font-mono tabular-nums">
                {summaryStats.teacherCount} evaluaciones
              </p>
            </div>
          </div>

          {insightsError && (
            <div className="px-4 py-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800">
              {insightsError}
            </div>
          )}

          {aiInsights && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-blue-700" />
                  <h3 className="font-display text-base font-bold text-slate-900">
                    Diagnóstico pedagógico generado con IA
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setAiInsights(null)}
                  className="text-slate-400 hover:text-slate-800 no-print cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-sm text-slate-700 leading-relaxed">{aiInsights.summary}</p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-2">
                <div>
                  <h4 className="text-xs font-semibold text-emerald-800 mb-2">Fortalezas detectadas</h4>
                  <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
                    {aiInsights.strengths.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-amber-800 mb-2">Áreas de oportunidad</h4>
                  <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
                    {aiInsights.opportunities.map((o, i) => (
                      <li key={i}>{o}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4 className="text-xs font-semibold text-blue-800 mb-2">Acciones sugeridas</h4>
                  <ul className="space-y-1.5 text-xs text-slate-600 list-disc pl-4">
                    {aiInsights.recommendations.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {/* Gráfica SVG por criterio */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Logro promedio por criterio / indicador
              </h3>
              <span className="text-xs text-slate-500">Escala 0% – 100%</span>
            </div>

            {submissions.length === 0 ? (
              <p className="text-sm text-slate-500 py-4">
                Los gráficos por criterio aparecerán en cuanto se registre la primera evaluación.
              </p>
            ) : (
              <div className="space-y-3">
                {criteriaBreakdown.map((c) => {
                  const barColor =
                    c.averagePct >= 80
                      ? '#047857'
                      : c.averagePct >= 60
                        ? '#1D4ED8'
                        : '#B45309';
                  return (
                    <div key={c.id} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-slate-800 truncate pr-4">{c.title}</span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900 shrink-0">
                          {c.averagePct}%
                        </span>
                      </div>
                      <svg className="w-full h-3 block" role="img" aria-label={`${c.title}: ${c.averagePct}%`}>
                        <rect x="0" y="0" width="100%" height="12" rx="4" fill="#F1F5F9" />
                        <rect
                          x="0"
                          y="0"
                          width={`${c.averagePct}%`}
                          height="12"
                          rx="4"
                          fill={barColor}
                        />
                      </svg>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Tabla detallada por alumno */}
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Resultados consolidados por alumno
              </h3>
              <div className="relative w-full sm:w-64 no-print">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchStudent}
                  onChange={(e) => setSearchStudent(e.target.value)}
                  placeholder="Buscar alumno..."
                  className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                />
              </div>
            </div>

            {loadingSubmissions ? (
              <div className="space-y-2 py-4">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-10 bg-slate-100 rounded animate-pulse" />
                ))}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2.5 pr-3 font-medium">Estudiante</th>
                      <th className="py-2.5 px-3 font-medium text-right">Auto</th>
                      <th className="py-2.5 px-3 font-medium text-right">Coev (N)</th>
                      <th className="py-2.5 px-3 font-medium text-right">Hetero</th>
                      <th className="py-2.5 px-3 font-medium text-right">Brecha</th>
                      <th className="py-2.5 px-3 font-medium text-right">Promedio</th>
                      <th className="py-2.5 pl-3 font-medium text-right no-print">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRows.map((row) => (
                      <tr key={row.student.id} className="hover:bg-slate-50/70">
                        <td className="py-3 pr-3">
                          <p className="font-medium text-slate-900">{row.student.fullName}</p>
                          {row.student.code && (
                            <p className="text-xs font-mono text-slate-400">{row.student.code}</p>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                          {row.selfAvg !== null ? `${row.selfAvg}%` : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                          {row.peerAvg !== null ? `${row.peerAvg}% (${row.peerCount})` : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700">
                          {row.teacherAvg !== null ? `${row.teacherAvg}%` : '—'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-xs">
                          {row.gapSelfMinusPeer !== null ? (
                            <span
                              className={
                                Math.abs(row.gapSelfMinusPeer) >= 15
                                  ? 'text-amber-700 font-semibold'
                                  : 'text-slate-500'
                              }
                            >
                              {row.gapSelfMinusPeer > 0 ? `+${row.gapSelfMinusPeer}%` : `${row.gapSelfMinusPeer}%`}
                            </span>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums font-semibold">
                          {row.combinedAvg !== null ? (
                            <span className={row.combinedAvg >= 70 ? 'text-emerald-700' : 'text-amber-700'}>
                              {row.combinedAvg}%
                            </span>
                          ) : (
                            <span className="text-slate-400 font-normal">Pendiente</span>
                          )}
                        </td>
                        <td className="py-3 pl-3 text-right no-print">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setGradingStudentId(row.student.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md cursor-pointer whitespace-nowrap"
                            >
                              <ClipboardCheck className="w-3.5 h-3.5" />
                              Evaluar
                            </button>
                            <button
                              type="button"
                              onClick={() => setInspectStudentId(row.student.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer whitespace-nowrap"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              Detalle
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {/* Modal: Expediente individual del estudiante */}
      {inspectedRow && activeSession && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 no-print">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="font-display text-lg font-bold text-slate-900">
                  {inspectedRow.student.fullName}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {inspectedRow.submissions.length} evaluaciones registradas en esta sesión
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectStudentId(null)}
                className="p-1 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              {inspectedRow.submissions.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-6">
                  Este alumno aún no tiene evaluaciones registradas.
                </p>
              ) : (
                inspectedRow.submissions.map((sub) => (
                  <div key={sub.id} className="border border-slate-200 rounded-lg p-4 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <div>
                        <span className="text-xs font-semibold text-blue-700">
                          {getEvaluationTypeLabel(sub.evaluationType)}
                        </span>
                        <span className="text-xs text-slate-500 ml-2">
                          Evaluador: {sub.evaluatorName}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="font-mono tabular-nums text-sm font-bold text-slate-900">
                          {sub.totalScore} / {sub.maxScore} ({sub.percentage}%)
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDeleteSubmission(sub)}
                          className="text-slate-400 hover:text-red-700 cursor-pointer"
                          title="Eliminar registro"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                      {activeSession.instrumentSnapshot.criteria.map((c) => {
                        const sel = sub.selections?.[c.id];
                        return (
                          <div key={c.id} className="flex items-center justify-between gap-2 py-1 border-b border-slate-50">
                            <span className="text-slate-600 truncate">{c.title}</span>
                            <span className="font-medium text-slate-900 shrink-0">
                              {sel ? `${sel.levelLabel} (${sel.points} pts)` : '—'}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    {sub.comment && (
                      <p className="text-xs text-slate-700 bg-slate-50 rounded p-2.5">
                        "{sub.comment}"
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal: Heteroevaluación docente con descriptores completos */}
      {gradingStudentId !== null && activeSession && (
        <TeacherGradingModal
          session={activeSession}
          teacherId={teacherId}
          initialStudentId={gradingStudentId}
          onClose={() => setGradingStudentId(null)}
        />
      )}
    </div>
  );
}
