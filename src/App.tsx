import { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { collection, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { LogOut, Sparkles } from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType, signOutTeacher } from './firebase';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { InstrumentStudio } from './components/InstrumentStudio';
import { GroupManager } from './components/GroupManager';
import { SessionQrManager } from './components/SessionQrManager';
import { ReportsView } from './components/ReportsView';
import { StudentAssessmentView } from './components/StudentAssessmentView';
import type { EvaluationInstrument, EvaluationSession, StudentGroup } from './types';

type TeacherTab = 'instruments' | 'groups' | 'sessions' | 'reports';

function getSessionParamFromUrl(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const val = params.get('session');
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

function AppContent() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [studentSessionId, setStudentSessionId] = useState<string | null>(() => getSessionParamFromUrl());

  const [activeTab, setActiveTab] = useState<TeacherTab>('instruments');
  const [openAiModalSignal, setOpenAiModalSignal] = useState(false);
  const [preselectedInstrumentId, setPreselectedInstrumentId] = useState<string | null>(null);
  const [selectedReportSessionId, setSelectedReportSessionId] = useState<string | null>(null);

  const [groups, setGroups] = useState<StudentGroup[]>([]);
  const [instruments, setInstruments] = useState<EvaluationInstrument[]>([]);
  const [sessions, setSessions] = useState<EvaluationSession[]>([]);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);

  useEffect(() => {
    const handlePop = () => {
      setStudentSessionId(getSessionParamFromUrl());
    };
    window.addEventListener('popstate', handlePop);
    return () => window.removeEventListener('popstate', handlePop);
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);

      if (nextUser) {
        const userPath = `users/${nextUser.uid}`;
        try {
          const userRef = doc(db, 'users', nextUser.uid);
          const snap = await getDoc(userRef);
          if (!snap.exists()) {
            await setDoc(userRef, {
              uid: nextUser.uid,
              displayName: (nextUser.displayName || 'Docente').slice(0, 120),
              email: (nextUser.email || '').slice(0, 160),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, userPath);
        }
      }
    });
    return unsubscribe;
  }, []);

  const loadGroups = useCallback(async (uid: string) => {
    const path = 'groups';
    try {
      const q = query(collection(db, 'groups'), where('teacherId', '==', uid), limit(100));
      const snap = await getDocs(q);
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<StudentGroup, 'id'>) }))
        .sort((a, b) => a.name.localeCompare(b.name, 'es'));
      setGroups(list);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }, []);

  const loadInstruments = useCallback(async (uid: string) => {
    const path = 'instruments';
    try {
      const q = query(collection(db, 'instruments'), where('teacherId', '==', uid), limit(100));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<EvaluationInstrument, 'id'>),
      }));
      setInstruments(list);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }, []);

  const loadSessions = useCallback(async (uid: string) => {
    const path = 'sessions';
    try {
      const q = query(collection(db, 'sessions'), where('teacherId', '==', uid), limit(100));
      const snap = await getDocs(q);
      const list = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<EvaluationSession, 'id'>),
      }));
      setSessions(list);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    }
  }, []);

  useEffect(() => {
    if (!authReady || !user || studentSessionId) return;
    setLoadingWorkspace(true);
    Promise.all([loadGroups(user.uid), loadInstruments(user.uid), loadSessions(user.uid)]).finally(() =>
      setLoadingWorkspace(false)
    );
  }, [authReady, user, studentSessionId, loadGroups, loadInstruments, loadSessions]);

  function enterStudentSession(sid: string) {
    const url = new URL(window.location.href);
    url.searchParams.set('session', sid);
    window.history.pushState({}, '', url.toString());
    setStudentSessionId(sid);
  }

  function exitStudentSession() {
    const url = new URL(window.location.href);
    url.searchParams.delete('session');
    window.history.pushState({}, '', url.toString());
    setStudentSessionId(null);
  }

  if (studentSessionId) {
    return (
      <StudentAssessmentView
        sessionId={studentSessionId}
        currentTeacherUid={user?.uid ?? null}
        onExitToTeacherPortal={exitStudentSession}
      />
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F7F8FA] flex items-center justify-center p-6">
        <p className="text-sm font-medium text-slate-600">Iniciando EvalúaIA...</p>
      </div>
    );
  }

  if (!user) {
    return <AuthGate onEnterStudentSession={enterStudentSession} />;
  }

  return (
    <div className="min-h-screen bg-[#F7F8FA] text-slate-900 flex flex-col">
      {/* Contrato estricto de barra superior: 3 zonas */}
      <header className="bg-white border-b border-slate-200 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('instruments')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            EvalúaIA
          </button>

          <nav className="flex items-center gap-5 sm:gap-7 overflow-x-auto text-sm font-medium">
            {(
              [
                { id: 'instruments', label: 'Instrumentos' },
                { id: 'groups', label: 'Grupos' },
                { id: 'sessions', label: 'Sesiones QR' },
                { id: 'reports', label: 'Reportes' },
              ] as const
            ).map((navItem) => {
              const isActive = activeTab === navItem.id;
              return (
                <button
                  key={navItem.id}
                  type="button"
                  onClick={() => setActiveTab(navItem.id)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'border-blue-700 text-slate-900 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {navItem.label}
                </button>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => {
              setActiveTab('instruments');
              setOpenAiModalSignal(true);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            Crear con IA
          </button>
        </div>
      </header>

      {/* Franja contextual docente */}
      <div className="bg-white border-b border-slate-200/80 no-print">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-slate-800">{user.displayName || user.email}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{instruments.length} instrumentos</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{groups.length} grupos</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{sessions.length} sesiones</span>
          </div>
          <button
            type="button"
            onClick={() => signOutTeacher()}
            className="inline-flex items-center gap-1.5 text-slate-600 hover:text-slate-900 transition-colors whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Cerrar sesión
          </button>
        </div>
      </div>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-8">
        {loadingWorkspace && instruments.length === 0 && groups.length === 0 && sessions.length === 0 ? (
          <div className="space-y-4">
            <div className="h-8 w-64 bg-slate-200/70 rounded animate-pulse" />
            <div className="h-48 bg-white border border-slate-200 rounded-xl animate-pulse" />
          </div>
        ) : (
          <>
            {activeTab === 'instruments' && (
              <InstrumentStudio
                teacherId={user.uid}
                instruments={instruments}
                onInstrumentsChanged={() => loadInstruments(user.uid)}
                onCreateSessionFromInstrument={(instId) => {
                  setPreselectedInstrumentId(instId);
                  setActiveTab('sessions');
                }}
                initialOpenAiModal={openAiModalSignal}
                onConsumeAiModalTrigger={() => setOpenAiModalSignal(false)}
              />
            )}

            {activeTab === 'groups' && (
              <GroupManager
                teacherId={user.uid}
                groups={groups}
                onGroupsChanged={() => loadGroups(user.uid)}
              />
            )}

            {activeTab === 'sessions' && (
              <SessionQrManager
                teacherId={user.uid}
                instruments={instruments}
                groups={groups}
                sessions={sessions}
                preselectedInstrumentId={preselectedInstrumentId}
                onClearPreselectedInstrument={() => setPreselectedInstrumentId(null)}
                onSessionsChanged={() => loadSessions(user.uid)}
                onOpenReport={(sid) => {
                  setSelectedReportSessionId(sid);
                  setActiveTab('reports');
                }}
                onPreviewStudentSession={enterStudentSession}
              />
            )}

            {activeTab === 'reports' && (
              <ReportsView
                teacherId={user.uid}
                sessions={sessions}
                initialSessionId={selectedReportSessionId}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  );
}
