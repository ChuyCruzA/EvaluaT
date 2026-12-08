import { useEffect, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { QRCodeSVG } from 'qrcode.react';
import {
  BarChart3,
  Check,
  ClipboardCheck,
  Copy,
  Download,
  ExternalLink,
  Lock,
  Plus,
  Printer,
  QrCode,
  Trash2,
  X,
} from 'lucide-react';
import { db, generateSafeId, handleFirestoreError, OperationType } from '../firebase';
import { TeacherGradingModal } from './TeacherGradingModal';
import {
  buildSessionMode,
  type EvaluationInstrument,
  type EvaluationSession,
  FIELD_LIMITS,
  getEnabledModes,
  getInstrumentTypeLabel,
  getSessionModeLabel,
  type GroupStudent,
  type StudentGroup,
} from '../types';

interface SessionQrManagerProps {
  teacherId: string;
  instruments: EvaluationInstrument[];
  groups: StudentGroup[];
  sessions: EvaluationSession[];
  preselectedInstrumentId?: string | null;
  onClearPreselectedInstrument?: () => void;
  onSessionsChanged: () => void;
  onOpenReport: (sessionId: string) => void;
  onPreviewStudentSession: (sessionId: string) => void;
}

export function SessionQrManager({
  teacherId,
  instruments,
  groups,
  sessions,
  preselectedInstrumentId,
  onClearPreselectedInstrument,
  onSessionsChanged,
  onOpenReport,
  onPreviewStudentSession,
}: SessionQrManagerProps) {
  const [showCreate, setShowCreate] = useState(Boolean(preselectedInstrumentId));
  const [title, setTitle] = useState('');
  const [instrumentId, setInstrumentId] = useState(preselectedInstrumentId || instruments[0]?.id || '');
  const [groupId, setGroupId] = useState(groups[0]?.id || '');
  const [enableSelf, setEnableSelf] = useState(true);
  const [enablePeer, setEnablePeer] = useState(true);
  const [enableTeacher, setEnableTeacher] = useState(true);
  const [allowComments, setAllowComments] = useState(true);
  const [requirePin, setRequirePin] = useState(false);
  const [pinCode, setPinCode] = useState('');
  const [creating, setCreating] = useState(false);

  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(sessions[0]?.id ?? null);
  const [selectedSessionPin, setSelectedSessionPin] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [printPosterMode, setPrintPosterMode] = useState(false);
  const [gradingSession, setGradingSession] = useState<EvaluationSession | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  const qrContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (preselectedInstrumentId) {
      setInstrumentId(preselectedInstrumentId);
      setShowCreate(true);
      const inst = instruments.find((i) => i.id === preselectedInstrumentId);
      if (inst && !title) {
        setTitle(inst.title);
      }
      onClearPreselectedInstrument?.();
    }
  }, [preselectedInstrumentId, instruments, title, onClearPreselectedInstrument]);

  useEffect(() => {
    if (!instrumentId && instruments.length > 0) setInstrumentId(instruments[0].id);
  }, [instruments, instrumentId]);

  useEffect(() => {
    if (!groupId && groups.length > 0) setGroupId(groups[0].id);
  }, [groups, groupId]);

  useEffect(() => {
    if (!selectedSessionId && sessions.length > 0) {
      setSelectedSessionId(sessions[0].id);
    } else if (selectedSessionId && !sessions.some((s) => s.id === selectedSessionId)) {
      setSelectedSessionId(sessions[0]?.id ?? null);
    }
  }, [sessions, selectedSessionId]);

  const activeSession = sessions.find((s) => s.id === selectedSessionId) ?? null;

  useEffect(() => {
    async function fetchPin() {
      if (!activeSession || !activeSession.requireAccessPin) {
        setSelectedSessionPin(null);
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'sessions', activeSession.id, 'private', 'pin'));
        if (snap.exists()) {
          setSelectedSessionPin(String(snap.data().pin || ''));
        } else {
          setSelectedSessionPin(null);
        }
      } catch {
        setSelectedSessionPin(null);
      }
    }
    fetchPin();
  }, [activeSession]);

  function getSessionUrl(sessionId: string): string {
    return `${window.location.origin}/?session=${encodeURIComponent(sessionId)}`;
  }

  async function handleCreateSession(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);

    const inst = instruments.find((i) => i.id === instrumentId);
    const grp = groups.find((g) => g.id === groupId);

    if (!inst || !grp) {
      setNotice({ type: 'error', text: 'Selecciona un instrumento y un grupo válidos.' });
      return;
    }

    const cleanPin = pinCode.trim();
    if (requirePin && (cleanPin.length < FIELD_LIMITS.pinMin || cleanPin.length > FIELD_LIMITS.pinMax)) {
      setNotice({
        type: 'error',
        text: `El PIN debe tener entre ${FIELD_LIMITS.pinMin} y ${FIELD_LIMITS.pinMax} caracteres.`,
      });
      return;
    }

    setCreating(true);
    try {
      // Obtener lista vigente de alumnos para incrustar un snapshot sin PII (solo id, nombre, matrícula)
      const stuSnap = await getDocs(
        query(collection(db, 'groups', grp.id, 'students'), orderBy('fullName', 'asc'), limit(FIELD_LIMITS.maxRoster))
      );
      const rosterSnapshot = stuSnap.docs.map((d) => {
        const data = d.data() as GroupStudent;
        return {
          id: d.id,
          fullName: data.fullName.slice(0, FIELD_LIMITS.studentName),
          code: (data.code || '').slice(0, FIELD_LIMITS.studentCode),
        };
      });

      if (rosterSnapshot.length === 0) {
        setNotice({
          type: 'error',
          text: `El grupo "${grp.name}" no tiene alumnos registrados. Agrega alumnos antes de crear la sesión.`,
        });
        setCreating(false);
        return;
      }

      const selectedMode = buildSessionMode({
        self: enableSelf,
        peer: enablePeer,
        teacher: enableTeacher,
      });

      if (!enableSelf && !enablePeer && !enableTeacher) {
        setNotice({ type: 'error', text: 'Elige al menos un tipo de evaluación.' });
        setCreating(false);
        return;
      }

      const sessionId = generateSafeId('ses', 22);
      const sessionPath = `sessions/${sessionId}`;
      const cleanTitle = (title.trim() || `${inst.title} · ${grp.name}`).slice(0, FIELD_LIMITS.instrumentTitle);

      try {
        const batch = writeBatch(db);
        batch.set(doc(db, 'sessions', sessionId), {
          teacherId,
          instrumentId: inst.id,
          groupId: grp.id,
          title: cleanTitle,
          groupName: grp.name.slice(0, FIELD_LIMITS.groupName),
          mode: selectedMode,
          isActive: true,
          allowComments,
          requireAccessPin: requirePin,
          instrumentSnapshot: {
            title: inst.title,
            type: inst.type,
            instructions: inst.instructions,
            maxScore: inst.maxScore,
            levels: inst.levels,
            criteria: inst.criteria,
          },
          rosterSnapshot,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (requirePin) {
          batch.set(doc(db, 'sessions', sessionId, 'private', 'pin'), {
            teacherId,
            pin: cleanPin,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, sessionPath);
      }

      setShowCreate(false);
      setTitle('');
      setPinCode('');
      setRequirePin(false);
      setSelectedSessionId(sessionId);
      onSessionsChanged();
      setNotice({ type: 'ok', text: 'Sesión creada y lista para evaluar.' });
    } catch (error) {
      setNotice({ type: 'error', text: error instanceof Error ? error.message : 'Error al crear la sesión.' });
    } finally {
      setCreating(false);
    }
  }

  async function updateSessionModeFlag(
    session: EvaluationSession,
    flag: 'self' | 'peer' | 'teacher'
  ) {
    const current = getEnabledModes(session.mode);
    const next = { ...current, [flag]: !current[flag] };
    if (!next.self && !next.peer && !next.teacher) {
      setNotice({ type: 'error', text: 'La sesión debe mantener al menos un tipo de evaluación activo.' });
      return;
    }
    const nextMode = buildSessionMode(next);
    const path = `sessions/${session.id}`;
    try {
      await updateDoc(doc(db, 'sessions', session.id), {
        mode: nextMode,
        updatedAt: serverTimestamp(),
      });
      onSessionsChanged();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async function toggleSessionActive(session: EvaluationSession) {
    const path = `sessions/${session.id}`;
    try {
      await updateDoc(doc(db, 'sessions', session.id), {
        isActive: !session.isActive,
        updatedAt: serverTimestamp(),
      });
      onSessionsChanged();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  }

  async function handleDeleteSession(session: EvaluationSession) {
    let activeOp = OperationType.LIST;
    let activePath = `sessions/${session.id}/submissions`;
    try {
      // Limpiar envíos filtrando por teacherId para cumplir las reglas de seguridad
      while (true) {
        const subSnap = await getDocs(
          query(
            collection(db, 'sessions', session.id, 'submissions'),
            where('teacherId', '==', teacherId),
            limit(400)
          )
        );
        if (subSnap.empty) break;
        activeOp = OperationType.DELETE;
        const batch = writeBatch(db);
        subSnap.docs.forEach((d) => batch.delete(d.ref));
        await batch.commit();
        if (subSnap.size < 400) break;
      }

      if (session.requireAccessPin) {
        activeOp = OperationType.DELETE;
        activePath = `sessions/${session.id}/private/pin`;
        await deleteDoc(doc(db, 'sessions', session.id, 'private', 'pin'));
      }

      activeOp = OperationType.DELETE;
      activePath = `sessions/${session.id}`;
      await deleteDoc(doc(db, 'sessions', session.id));

      onSessionsChanged();
      setNotice({ type: 'ok', text: `Sesión "${session.title}" eliminada.` });
    } catch (error) {
      handleFirestoreError(error, activeOp, activePath);
    }
  }

  async function copyLink(sessionId: string) {
    try {
      await navigator.clipboard.writeText(getSessionUrl(sessionId));
      setCopiedId(sessionId);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Ignorar si clipboard bloqueado
    }
  }

  function downloadQrPng(session: EvaluationSession) {
    const svg = qrContainerRef.current?.querySelector('svg');
    if (!svg) return;
    const svgData = new XMLSerializer().serializeToString(svg);
    const svgBlob = new Blob([svgData], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const pad = 40;
      canvas.width = img.width + pad * 2;
      canvas.height = img.height + pad * 2;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, pad, pad);
        const pngUrl = canvas.toDataURL('image/png');
        const link = document.createElement('a');
        link.href = pngUrl;
        link.download = `qr_${session.title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}.png`;
        link.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  }

  function printQrPoster() {
    setPrintPosterMode(true);
    setTimeout(() => {
      window.print();
      setPrintPosterMode(false);
    }, 100);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Sesiones en línea y códigos QR</h1>
          <p className="text-sm text-slate-600 mt-1">
            Publica un instrumento para un grupo y comparte el código QR para autoevaluaciones o coevaluaciones en vivo.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((v) => !v)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Nueva sesión QR
        </button>
      </div>

      {notice && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between no-print ${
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

      {showCreate && (
        <form onSubmit={handleCreateSession} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 no-print">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="font-display text-base font-semibold text-slate-900">Configurar sesión de evaluación</h2>
            <button type="button" onClick={() => setShowCreate(false)} className="text-slate-500 hover:text-slate-900 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          {instruments.length === 0 || groups.length === 0 ? (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-4">
              Necesitas tener al menos un instrumento guardado y un grupo con alumnos antes de abrir una sesión QR.
            </p>
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Instrumento *</label>
                  <select
                    value={instrumentId}
                    onChange={(e) => setInstrumentId(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  >
                    {instruments.map((inst) => (
                      <option key={inst.id} value={inst.id}>
                        {inst.title} ({getInstrumentTypeLabel(inst.type)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Grupo participante *</label>
                  <select
                    value={groupId}
                    onChange={(e) => setGroupId(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  >
                    {groups.map((grp) => (
                      <option key={grp.id} value={grp.id}>
                        {grp.name} ({grp.studentCount} alumnos)
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-2">
                  Tipos de evaluación habilitados (puedes seleccionar uno o varios) *
                </label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <label
                    className={`p-3.5 rounded-lg border cursor-pointer transition-colors flex items-start gap-2.5 ${
                      enableSelf ? 'bg-blue-50/70 border-blue-700' : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={enableSelf}
                      onChange={(e) => setEnableSelf(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-blue-700"
                    />
                    <div>
                      <p className="text-sm font-semibold text-slate-900">Autoevaluación</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        El alumno reflexiona y evalúa su propio desempeño vía QR.
                      </p>
                    </div>
                  </label>

                  <label
                    className={`p-3.5 rounded-lg border cursor-pointer transition-colors flex items-start gap-2.5 ${
                      enablePeer ? 'bg-blue-50/70 border-blue-700' : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={enablePeer}
                      onChange={(e) => setEnablePeer(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-blue-700"
                    />
                    <div>
                      <p className="text-sm font-semibold text-slate-900">Coevaluación</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Los alumnos evalúan el trabajo de sus compañeros vía QR.
                      </p>
                    </div>
                  </label>

                  <label
                    className={`p-3.5 rounded-lg border cursor-pointer transition-colors flex items-start gap-2.5 ${
                      enableTeacher ? 'bg-blue-50/70 border-blue-700' : 'bg-white border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={enableTeacher}
                      onChange={(e) => setEnableTeacher(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-blue-700"
                    />
                    <div>
                      <p className="text-sm font-semibold text-slate-900">Heteroevaluación</p>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Tú como docente evalúas directamente a cada alumno del grupo.
                      </p>
                    </div>
                  </label>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">Nombre de la sesión</label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.instrumentTitle}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Ej. Evaluación integral exposición Unidad 2"
                    className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>
                <div className="flex flex-col justify-end gap-2">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={allowComments}
                      onChange={(e) => setAllowComments(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    Permitir comentarios de retroalimentación o reflexión
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={requirePin}
                      onChange={(e) => setRequirePin(e.target.checked)}
                      className="rounded border-slate-300 text-blue-700"
                    />
                    Proteger acceso QR con PIN de aula (4 a 12 caracteres)
                  </label>
                </div>
              </div>

              {requirePin && (
                <div className="max-w-xs">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">PIN de acceso</label>
                  <input
                    type="text"
                    required
                    minLength={FIELD_LIMITS.pinMin}
                    maxLength={FIELD_LIMITS.pinMax}
                    value={pinCode}
                    onChange={(e) => setPinCode(e.target.value)}
                    placeholder="Ej. 2026"
                    className="w-full px-3.5 py-2 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={creating || (!enableSelf && !enablePeer && !enableTeacher)}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg cursor-pointer"
                >
                  {creating ? 'Creando sesión...' : 'Crear sesión de evaluación'}
                </button>
              </div>
            </>
          )}
        </form>
      )}

      {sessions.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center no-print">
          <QrCode className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h2 className="font-display text-lg font-semibold text-slate-900">Aún no hay sesiones publicadas</h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto mt-1 mb-5">
            Vincula un instrumento con un grupo escolar para generar un código QR y recibir evaluaciones en línea al instante.
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Crear primera sesión QR
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Lista de sesiones */}
          <aside className="lg:col-span-5 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden no-print">
            <div className="px-4 py-3 bg-slate-50/70 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Sesiones creadas</span>
              <span className="text-xs font-mono tabular-nums text-slate-500">{sessions.length}</span>
            </div>
            {sessions.map((ses) => {
              const selected = ses.id === selectedSessionId;
              return (
                <div
                  key={ses.id}
                  onClick={() => setSelectedSessionId(ses.id)}
                  className={`p-4 cursor-pointer transition-colors ${selected ? 'bg-blue-50/60' : 'hover:bg-slate-50'}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className={`text-sm font-semibold truncate ${selected ? 'text-blue-900' : 'text-slate-900'}`}>
                        {ses.title}
                      </p>
                      <p className="text-xs text-slate-500 mt-1 truncate">
                        {[
                          ses.groupName,
                          getSessionModeLabel(ses.mode),
                          `${ses.rosterSnapshot.length} alumnos`,
                        ].join(' · ')}
                      </p>
                    </div>
                    <span
                      className={`text-xs font-medium shrink-0 ${
                        ses.isActive ? 'text-emerald-700' : 'text-slate-500'
                      }`}
                    >
                      {ses.isActive ? 'Activa' : 'Cerrada'}
                    </span>
                  </div>
                </div>
              );
            })}
          </aside>

          {/* Tarjeta QR y controles */}
          <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 print-container">
            {activeSession && (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-slate-900">{activeSession.title}</h2>
                    <p className="text-xs text-slate-500 mt-1">
                      {[
                        activeSession.groupName,
                        getSessionModeLabel(activeSession.mode),
                        getInstrumentTypeLabel(activeSession.instrumentSnapshot.type),
                        `${activeSession.instrumentSnapshot.criteria.length} criterios`,
                      ].join(' · ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 no-print">
                    <button
                      type="button"
                      onClick={() => toggleSessionActive(activeSession)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                        activeSession.isActive
                          ? 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                          : 'text-slate-700 bg-slate-100 border-slate-200 hover:bg-slate-200'
                      }`}
                    >
                      {activeSession.isActive ? 'Sesión abierta (Cerrar)' : 'Sesión cerrada (Reabrir)'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSession(activeSession)}
                      className="p-1.5 text-slate-500 hover:text-red-700 border border-slate-200 rounded-lg cursor-pointer"
                      aria-label="Eliminar sesión"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Selector rápido de modalidades activas en la sesión */}
                <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 px-3.5 bg-slate-50 border border-slate-200 rounded-lg no-print">
                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <span className="font-semibold text-slate-700">Modalidades activas:</span>
                    {(
                      [
                        { key: 'self', label: 'Autoevaluación' },
                        { key: 'peer', label: 'Coevaluación' },
                        { key: 'teacher', label: 'Heteroevaluación' },
                      ] as const
                    ).map((opt) => {
                      const enabled = getEnabledModes(activeSession.mode)[opt.key];
                      return (
                        <label key={opt.key} className="inline-flex items-center gap-1.5 cursor-pointer text-slate-700">
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={() => updateSessionModeFlag(activeSession, opt.key)}
                            className="rounded border-slate-300 text-blue-700"
                          />
                          <span>{opt.label}</span>
                        </label>
                      );
                    })}
                  </div>

                  {getEnabledModes(activeSession.mode).teacher && (
                    <button
                      type="button"
                      onClick={() => setGradingSession(activeSession)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap cursor-pointer"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      Evaluar alumnos (Heteroevaluación)
                    </button>
                  )}
                </div>

                {/* Bloque QR central */}
                <div className="flex flex-col md:flex-row items-center gap-8 py-2">
                  <div
                    ref={qrContainerRef}
                    className="p-5 bg-white border border-slate-200 rounded-xl shrink-0 flex flex-col items-center"
                  >
                    <QRCodeSVG
                      value={getSessionUrl(activeSession.id)}
                      size={printPosterMode ? 260 : 210}
                      level="M"
                      bgColor="#FFFFFF"
                      fgColor="#0F172A"
                    />
                    <span className="mt-3 font-mono text-[11px] text-slate-500 select-all">
                      {activeSession.id}
                    </span>
                  </div>

                  <div className="flex-1 space-y-4 w-full">
                    <div>
                      <h3 className="font-display text-base font-semibold text-slate-900">
                        {activeSession.mode === 'teacher'
                          ? 'Sesión de heteroevaluación docente'
                          : 'Instrucciones para proyectar en clase'}
                      </h3>
                      <p className="text-sm text-slate-600 mt-1 leading-relaxed">
                        {activeSession.mode === 'teacher' ? (
                          <>
                            Esta sesión está configurada solo para tu evaluación como docente. Usa el botón{' '}
                            <span className="font-medium text-slate-900">Evaluar alumnos (Heteroevaluación)</span> o activa Autoevaluación/Coevaluación arriba si deseas recibir respuestas por QR.
                          </>
                        ) : (
                          <>
                            Pide a tus estudiantes escanear este código QR con su teléfono o abrir el enlace directo. Al entrar, seleccionarán su nombre de <span className="font-medium text-slate-900">{activeSession.groupName}</span>.
                          </>
                        )}
                      </p>
                    </div>

                    {activeSession.requireAccessPin && (
                      <div className="inline-flex items-center gap-2 px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
                        <Lock className="w-3.5 h-3.5 text-slate-500" />
                        <span>PIN del aula:</span>
                        <span className="font-mono font-semibold text-slate-900 text-sm">
                          {selectedSessionPin || '••••'}
                        </span>
                      </div>
                    )}

                    <div className="space-y-2 no-print">
                      <label className="block text-xs font-medium text-slate-500">Enlace directo</label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={getSessionUrl(activeSession.id)}
                          className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-700"
                        />
                        <button
                          type="button"
                          onClick={() => copyLink(activeSession.id)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap cursor-pointer"
                        >
                          {copiedId === activeSession.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-700" />
                              Copiado
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Copiar
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1 no-print">
                      <button
                        type="button"
                        onClick={() => downloadQrPng(activeSession)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Descargar PNG
                      </button>
                      <button
                        type="button"
                        onClick={printQrPoster}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        Imprimir cartel QR
                      </button>
                      <button
                        type="button"
                        onClick={() => onPreviewStudentSession(activeSession.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Vista alumno
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenReport(activeSession.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        <BarChart3 className="w-3.5 h-3.5" />
                        Ver reportes
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {gradingSession && (
        <TeacherGradingModal
          session={gradingSession}
          teacherId={teacherId}
          onClose={() => setGradingSession(null)}
        />
      )}
    </div>
  );
}
