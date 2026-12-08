import { useEffect, useMemo, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { ClipboardPaste, Pencil, Plus, Search, Trash2, UserPlus, Users, X } from 'lucide-react';
import { db, generateSafeId, handleFirestoreError, OperationType } from '../firebase';
import {
  FIELD_LIMITS,
  type GroupStudent,
  parseBulkStudentList,
  type ParsedStudentCandidate,
  type StudentGroup,
} from '../types';

interface GroupManagerProps {
  teacherId: string;
  groups: StudentGroup[];
  onGroupsChanged: () => void;
}

export function GroupManager({ teacherId, groups, onGroupsChanged }: GroupManagerProps) {
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(groups[0]?.id ?? null);
  const [students, setStudents] = useState<GroupStudent[]>([]);
  const [loadingStudents, setLoadingStudents] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');

  // Crear / editar grupo
  const [showGroupForm, setShowGroupForm] = useState(false);
  const [editingGroup, setEditingGroup] = useState<StudentGroup | null>(null);
  const [groupName, setGroupName] = useState('');
  const [groupSubject, setGroupSubject] = useState('');
  const [groupTerm, setGroupTerm] = useState('2026-2027');
  const [groupDescription, setGroupDescription] = useState('');
  const [savingGroup, setSavingGroup] = useState(false);

  // Agregar / editar alumno individual
  const [showStudentForm, setShowStudentForm] = useState(false);
  const [editingStudent, setEditingStudent] = useState<GroupStudent | null>(null);
  const [studentName, setStudentName] = useState('');
  const [studentCode, setStudentCode] = useState('');
  const [studentEmail, setStudentEmail] = useState('');
  const [savingStudent, setSavingStudent] = useState(false);

  // Carga masiva pegando lista
  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkRawText, setBulkRawText] = useState('');
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [importingBulk, setImportingBulk] = useState(false);

  const [feedbackMsg, setFeedbackMsg] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);

  useEffect(() => {
    if (!selectedGroupId && groups.length > 0) {
      setSelectedGroupId(groups[0].id);
    } else if (selectedGroupId && !groups.some((g) => g.id === selectedGroupId)) {
      setSelectedGroupId(groups[0]?.id ?? null);
    }
  }, [groups, selectedGroupId]);

  const selectedGroup = useMemo(
    () => groups.find((g) => g.id === selectedGroupId) ?? null,
    [groups, selectedGroupId]
  );

  async function loadStudents(groupId: string) {
    setLoadingStudents(true);
    const path = `groups/${groupId}/students`;
    try {
      const q = query(collection(db, 'groups', groupId, 'students'), orderBy('fullName', 'asc'), limit(200));
      const snap = await getDocs(q);
      const list: GroupStudent[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<GroupStudent, 'id'>),
      }));
      setStudents(list);
    } catch (error) {
      handleFirestoreError(error, OperationType.LIST, path);
    } finally {
      setLoadingStudents(false);
    }
  }

  useEffect(() => {
    if (selectedGroupId) {
      loadStudents(selectedGroupId);
    } else {
      setStudents([]);
    }
  }, [selectedGroupId]);

  const parsedCandidates: ParsedStudentCandidate[] = useMemo(() => {
    return parseBulkStudentList(bulkRawText, students);
  }, [bulkRawText, students]);

  const filteredStudents = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    if (!term) return students;
    return students.filter(
      (s) =>
        s.fullName.toLowerCase().includes(term) ||
        s.code.toLowerCase().includes(term) ||
        s.email.toLowerCase().includes(term)
    );
  }, [students, searchTerm]);

  function openNewGroupForm() {
    setEditingGroup(null);
    setGroupName('');
    setGroupSubject('');
    setGroupTerm('2026-2027');
    setGroupDescription('');
    setShowGroupForm(true);
  }

  function openEditGroupForm(group: StudentGroup) {
    setEditingGroup(group);
    setGroupName(group.name);
    setGroupSubject(group.subject);
    setGroupTerm(group.academicTerm);
    setGroupDescription(group.description);
    setShowGroupForm(true);
  }

  async function handleSaveGroup(e: React.FormEvent) {
    e.preventDefault();
    const cleanName = groupName.trim().slice(0, FIELD_LIMITS.groupName);
    if (!cleanName) return;
    setSavingGroup(true);
    setFeedbackMsg(null);

    try {
      if (editingGroup) {
        const path = `groups/${editingGroup.id}`;
        try {
          await updateDoc(doc(db, 'groups', editingGroup.id), {
            name: cleanName,
            subject: groupSubject.trim().slice(0, FIELD_LIMITS.subject),
            academicTerm: groupTerm.trim().slice(0, FIELD_LIMITS.academicTerm),
            description: groupDescription.trim().slice(0, FIELD_LIMITS.description),
            studentCount: editingGroup.studentCount,
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
        setFeedbackMsg({ type: 'ok', text: 'Grupo actualizado correctamente.' });
      } else {
        const newId = generateSafeId('grp');
        const path = `groups/${newId}`;
        try {
          await setDoc(doc(db, 'groups', newId), {
            teacherId,
            name: cleanName,
            subject: groupSubject.trim().slice(0, FIELD_LIMITS.subject),
            academicTerm: groupTerm.trim().slice(0, FIELD_LIMITS.academicTerm),
            description: groupDescription.trim().slice(0, FIELD_LIMITS.description),
            studentCount: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setSelectedGroupId(newId);
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
        setFeedbackMsg({ type: 'ok', text: `Grupo "${cleanName}" creado en la nube.` });
      }
      setShowGroupForm(false);
      onGroupsChanged();
    } catch (error) {
      setFeedbackMsg({ type: 'error', text: error instanceof Error ? error.message : 'Error al guardar el grupo.' });
    } finally {
      setSavingGroup(false);
    }
  }

  async function handleDeleteGroup(group: StudentGroup) {
    setFeedbackMsg(null);
    try {
      // Eliminar alumnos de la subcolección antes de eliminar el grupo
      const snap = await getDocs(query(collection(db, 'groups', group.id, 'students'), limit(200)));
      const docs = snap.docs;
      for (let i = 0; i < docs.length; i += 400) {
        const batch = writeBatch(db);
        docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
        await batch.commit();
      }
      await deleteDoc(doc(db, 'groups', group.id));
      setFeedbackMsg({ type: 'ok', text: `Grupo "${group.name}" eliminado.` });
      onGroupsChanged();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `groups/${group.id}`);
    }
  }

  function openNewStudentForm() {
    setEditingStudent(null);
    setStudentName('');
    setStudentCode('');
    setStudentEmail('');
    setShowStudentForm(true);
  }

  function openEditStudentForm(student: GroupStudent) {
    setEditingStudent(student);
    setStudentName(student.fullName);
    setStudentCode(student.code);
    setStudentEmail(student.email);
    setShowStudentForm(true);
  }

  async function handleSaveStudent(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedGroup) return;
    const cleanName = studentName.trim().slice(0, FIELD_LIMITS.studentName);
    if (!cleanName) return;
    setSavingStudent(true);
    setFeedbackMsg(null);

    try {
      if (editingStudent) {
        const path = `groups/${selectedGroup.id}/students/${editingStudent.id}`;
        try {
          await updateDoc(doc(db, 'groups', selectedGroup.id, 'students', editingStudent.id), {
            fullName: cleanName,
            code: studentCode.trim().slice(0, FIELD_LIMITS.studentCode),
            email: studentEmail.trim().slice(0, FIELD_LIMITS.email),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
        setFeedbackMsg({ type: 'ok', text: 'Datos del alumno actualizados.' });
      } else {
        const newStudentId = generateSafeId('stu');
        const path = `groups/${selectedGroup.id}/students/${newStudentId}`;
        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'groups', selectedGroup.id, 'students', newStudentId), {
            teacherId,
            groupId: selectedGroup.id,
            fullName: cleanName,
            code: studentCode.trim().slice(0, FIELD_LIMITS.studentCode),
            email: studentEmail.trim().slice(0, FIELD_LIMITS.email),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'groups', selectedGroup.id), {
            studentCount: students.length + 1,
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, path);
        }
        setFeedbackMsg({ type: 'ok', text: `Alumno "${cleanName}" agregado.` });
      }

      setShowStudentForm(false);
      await loadStudents(selectedGroup.id);
      onGroupsChanged();
    } catch (error) {
      setFeedbackMsg({ type: 'error', text: error instanceof Error ? error.message : 'Error al guardar alumno.' });
    } finally {
      setSavingStudent(false);
    }
  }

  async function handleDeleteStudent(student: GroupStudent) {
    if (!selectedGroup) return;
    const path = `groups/${selectedGroup.id}/students/${student.id}`;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'groups', selectedGroup.id, 'students', student.id));
      batch.update(doc(db, 'groups', selectedGroup.id), {
        studentCount: Math.max(0, students.length - 1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      await loadStudents(selectedGroup.id);
      onGroupsChanged();
      setFeedbackMsg({ type: 'ok', text: `Se eliminó a ${student.fullName}.` });
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  }

  async function handleBulkImport() {
    if (!selectedGroup) return;
    const toImport = parsedCandidates.filter((c) => !(skipDuplicates && c.isDuplicate));
    if (toImport.length === 0) return;

    const maxAllowed = FIELD_LIMITS.maxRoster - students.length;
    const bounded = toImport.slice(0, Math.max(0, maxAllowed));
    if (bounded.length === 0) {
      setFeedbackMsg({ type: 'error', text: `El grupo alcanzó el límite máximo de ${FIELD_LIMITS.maxRoster} alumnos.` });
      return;
    }

    setImportingBulk(true);
    setFeedbackMsg(null);
    try {
      const path = `groups/${selectedGroup.id}/students`;
      try {
        for (let i = 0; i < bounded.length; i += 400) {
          const chunk = bounded.slice(i, i + 400);
          const batch = writeBatch(db);
          chunk.forEach((candidate) => {
            const sid = generateSafeId('stu');
            batch.set(doc(db, 'groups', selectedGroup.id, 'students', sid), {
              teacherId,
              groupId: selectedGroup.id,
              fullName: candidate.fullName.slice(0, FIELD_LIMITS.studentName),
              code: candidate.code.slice(0, FIELD_LIMITS.studentCode),
              email: candidate.email.slice(0, FIELD_LIMITS.email),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          });
          if (i + 400 >= bounded.length) {
            batch.update(doc(db, 'groups', selectedGroup.id), {
              studentCount: students.length + bounded.length,
              updatedAt: serverTimestamp(),
            });
          }
          await batch.commit();
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, path);
      }

      setBulkRawText('');
      setShowBulkModal(false);
      await loadStudents(selectedGroup.id);
      onGroupsChanged();
      setFeedbackMsg({
        type: 'ok',
        text: `Se importaron ${bounded.length} alumnos al grupo "${selectedGroup.name}".`,
      });
    } catch (error) {
      setFeedbackMsg({ type: 'error', text: error instanceof Error ? error.message : 'Error en la carga masiva.' });
    } finally {
      setImportingBulk(false);
    }
  }

  // Sincronizar studentCount si difiere
  useEffect(() => {
    if (!selectedGroup || loadingStudents) return;
    if (selectedGroup.studentCount !== students.length) {
      updateDoc(doc(db, 'groups', selectedGroup.id), {
        studentCount: students.length,
        updatedAt: serverTimestamp(),
      })
        .then(() => onGroupsChanged())
        .catch(() => {
          // Ignorar silenciosamente si el grupo fue eliminado
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [students.length, selectedGroup?.id, loadingStudents]);

  // Evitar importación no usada de where en caso futuro
  void where;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900">Grupos y listas de alumnos</h1>
          <p className="text-sm text-slate-600 mt-1">
            Organiza tus clases y pega listas completas desde Excel o texto para registrar alumnos de forma masiva.
          </p>
        </div>
        <button
          type="button"
          onClick={openNewGroupForm}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Nuevo grupo
        </button>
      </div>

      {feedbackMsg && (
        <div
          className={`px-4 py-3 rounded-lg border text-sm flex items-center justify-between ${
            feedbackMsg.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          <span>{feedbackMsg.text}</span>
          <button
            type="button"
            onClick={() => setFeedbackMsg(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
            aria-label="Cerrar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {showGroupForm && (
        <form onSubmit={handleSaveGroup} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <h2 className="font-display text-base font-semibold text-slate-900">
              {editingGroup ? 'Editar grupo' : 'Crear nuevo grupo'}
            </h2>
            <button
              type="button"
              onClick={() => setShowGroupForm(false)}
              className="text-slate-500 hover:text-slate-900 cursor-pointer"
              aria-label="Cancelar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Nombre del grupo *</label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.groupName}
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder="Ej. 3° B - Secundaria"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Asignatura / Materia</label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.subject}
                value={groupSubject}
                onChange={(e) => setGroupSubject(e.target.value)}
                placeholder="Ej. Historia Universal"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">Ciclo o periodo</label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.academicTerm}
                value={groupTerm}
                onChange={(e) => setGroupTerm(e.target.value)}
                placeholder="Ej. 2026-2027"
                className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Notas del grupo (opcional)</label>
            <input
              type="text"
              maxLength={FIELD_LIMITS.description}
              value={groupDescription}
              onChange={(e) => setGroupDescription(e.target.value)}
              placeholder="Ej. Turno matutino, equipos de laboratorio"
              className="w-full px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
            />
          </div>
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setShowGroupForm(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingGroup}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
            >
              {savingGroup ? 'Guardando...' : editingGroup ? 'Guardar cambios' : 'Crear grupo'}
            </button>
          </div>
        </form>
      )}

      {groups.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <Users className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h2 className="font-display text-lg font-semibold text-slate-900">Aún no tienes grupos registrados</h2>
          <p className="text-sm text-slate-600 max-w-md mx-auto mt-1 mb-5">
            Crea tu primer grupo escolar para importar tu lista de alumnos y vincularla con sesiones de autoevaluación o coevaluación por QR.
          </p>
          <button
            type="button"
            onClick={openNewGroupForm}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Crear primer grupo
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Lista de grupos */}
          <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-xl divide-y divide-slate-200 overflow-hidden">
            <div className="px-4 py-3 bg-slate-50/70 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Mis grupos</span>
              <span className="text-xs font-mono tabular-nums text-slate-500">{groups.length}</span>
            </div>
            {groups.map((grp) => {
              const active = grp.id === selectedGroupId;
              return (
                <div
                  key={grp.id}
                  onClick={() => setSelectedGroupId(grp.id)}
                  className={`p-4 cursor-pointer transition-colors ${
                    active ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className={`text-sm font-semibold truncate ${active ? 'text-blue-900' : 'text-slate-900'}`}>
                        {grp.name}
                      </p>
                      <p className="text-xs text-slate-500 mt-1 truncate">
                        {[grp.subject || 'Sin asignatura', grp.academicTerm || 'Periodo activo'].join(' · ')}
                      </p>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-slate-700 shrink-0">
                      {grp.studentCount} alum.
                    </span>
                  </div>
                </div>
              );
            })}
          </aside>

          {/* Detalle y lista de alumnos */}
          <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            {selectedGroup && (
              <>
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="font-display text-xl font-bold text-slate-900">{selectedGroup.name}</h2>
                    <p className="text-xs text-slate-500 mt-1">
                      {[
                        selectedGroup.subject || 'Sin asignatura especificada',
                        selectedGroup.academicTerm || 'Sin periodo',
                        `${students.length} alumnos inscritos`,
                      ].join(' · ')}
                    </p>
                    {selectedGroup.description && (
                      <p className="text-sm text-slate-600 mt-2">{selectedGroup.description}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditGroupForm(selectedGroup)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 border border-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteGroup(selectedGroup)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 border border-slate-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Eliminar
                    </button>
                  </div>
                </div>

                {/* Barra de acciones sobre alumnos */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      placeholder="Buscar alumno o matrícula..."
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                    />
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={openNewStudentForm}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <UserPlus className="w-4 h-4" />
                      Agregar alumno
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowBulkModal(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <ClipboardPaste className="w-4 h-4" />
                      Pegar lista masiva
                    </button>
                  </div>
                </div>

                {showStudentForm && (
                  <form
                    onSubmit={handleSaveStudent}
                    className="p-4 bg-slate-50 border border-slate-200 rounded-lg space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-slate-800">
                        {editingStudent ? 'Editar alumno' : 'Nuevo alumno'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowStudentForm(false)}
                        className="text-slate-500 hover:text-slate-900 cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <input
                        type="text"
                        required
                        maxLength={FIELD_LIMITS.studentName}
                        value={studentName}
                        onChange={(e) => setStudentName(e.target.value)}
                        placeholder="Nombre completo *"
                        className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                      />
                      <input
                        type="text"
                        maxLength={FIELD_LIMITS.studentCode}
                        value={studentCode}
                        onChange={(e) => setStudentCode(e.target.value)}
                        placeholder="Matrícula / N° lista"
                        className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                      />
                      <input
                        type="email"
                        maxLength={FIELD_LIMITS.email}
                        value={studentEmail}
                        onChange={(e) => setStudentEmail(e.target.value)}
                        placeholder="Correo (opcional)"
                        className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowStudentForm(false)}
                        className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={savingStudent}
                        className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer"
                      >
                        {savingStudent ? 'Guardando...' : 'Guardar alumno'}
                      </button>
                    </div>
                  </form>
                )}

                {loadingStudents ? (
                  <div className="space-y-2 py-4">
                    {[1, 2, 3, 4].map((n) => (
                      <div key={n} className="h-10 bg-slate-100 rounded animate-pulse" />
                    ))}
                  </div>
                ) : filteredStudents.length === 0 ? (
                  <div className="py-10 text-center border border-dashed border-slate-300 rounded-lg">
                    <p className="text-sm font-medium text-slate-700">
                      {students.length === 0
                        ? 'Este grupo aún no tiene alumnos.'
                        : 'No hay alumnos que coincidan con tu búsqueda.'}
                    </p>
                    {students.length === 0 && (
                      <p className="text-xs text-slate-500 mt-1 mb-4">
                        Usa "Pegar lista masiva" para copiar y pegar los nombres desde tu lista escolar.
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs text-slate-500">
                          <th className="py-2.5 pr-3 font-medium w-10">#</th>
                          <th className="py-2.5 px-3 font-medium">Nombre completo</th>
                          <th className="py-2.5 px-3 font-medium">Código / Matrícula</th>
                          <th className="py-2.5 px-3 font-medium">Correo</th>
                          <th className="py-2.5 pl-3 font-medium text-right">Acciones</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredStudents.map((stu, idx) => (
                          <tr key={stu.id} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-2.5 pr-3 font-mono tabular-nums text-xs text-slate-400">
                              {idx + 1}
                            </td>
                            <td className="py-2.5 px-3 font-medium text-slate-900">{stu.fullName}</td>
                            <td className="py-2.5 px-3 font-mono tabular-nums text-xs text-slate-600">
                              {stu.code || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-xs text-slate-500">{stu.email || '—'}</td>
                            <td className="py-2.5 pl-3 text-right">
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditStudentForm(stu)}
                                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded cursor-pointer"
                                  aria-label={`Editar a ${stu.fullName}`}
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteStudent(stu)}
                                  className="p-1.5 text-slate-500 hover:text-red-700 rounded cursor-pointer"
                                  aria-label={`Eliminar a ${stu.fullName}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Modal de carga masiva pegando lista */}
      {showBulkModal && selectedGroup && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  Importar lista de alumnos — {selectedGroup.name}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pega un alumno por línea. Acepta listas numeradas, tabuladores de Excel o datos separados por comas.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5 flex-1">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">
                  Pega aquí tu lista de alumnos
                </label>
                <textarea
                  rows={7}
                  value={bulkRawText}
                  onChange={(e) => setBulkRawText(e.target.value)}
                  placeholder={
                    'Ejemplo:\n1. Ana Sofía Mendoza López\nCarlos Eduardo Ramírez\tA01234\nMaría Fernanda Torres, fernanda@escuela.edu\nJosé Luis Aguilar - 202604'
                  }
                  className="w-full px-3.5 py-2.5 text-sm font-mono border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700/20 focus:border-blue-700"
                />
              </div>

              <div className="flex items-center justify-between text-xs text-slate-600">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-700"
                  />
                  Omitir nombres duplicados ya inscritos en el grupo
                </label>
                <span className="font-mono tabular-nums font-medium">
                  Detectados: {parsedCandidates.length} · A importar:{' '}
                  {parsedCandidates.filter((c) => !(skipDuplicates && c.isDuplicate)).length}
                </span>
              </div>

              {parsedCandidates.length > 0 && (
                <div className="border border-slate-200 rounded-lg overflow-hidden max-h-56 overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="bg-slate-50 border-b border-slate-200 text-slate-500 sticky top-0">
                      <tr>
                        <th className="py-2 px-3 font-medium">Nombre detectado</th>
                        <th className="py-2 px-3 font-medium">Matrícula / Código</th>
                        <th className="py-2 px-3 font-medium">Correo</th>
                        <th className="py-2 px-3 font-medium text-right">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {parsedCandidates.map((cand, i) => (
                        <tr
                          key={`${cand.fullName}-${i}`}
                          className={cand.isDuplicate && skipDuplicates ? 'bg-amber-50/50 text-slate-400' : ''}
                        >
                          <td className="py-2 px-3 font-medium">{cand.fullName}</td>
                          <td className="py-2 px-3 font-mono tabular-nums">{cand.code || '—'}</td>
                          <td className="py-2 px-3">{cand.email || '—'}</td>
                          <td className="py-2 px-3 text-right">
                            {cand.isDuplicate ? (
                              <span className="text-amber-700 font-medium">Duplicado</span>
                            ) : (
                              <span className="text-emerald-700 font-medium">Listo</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowBulkModal(false)}
                className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200/70 rounded-lg transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={
                  importingBulk ||
                  parsedCandidates.filter((c) => !(skipDuplicates && c.isDuplicate)).length === 0
                }
                onClick={handleBulkImport}
                className="px-4 py-2 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
              >
                {importingBulk
                  ? 'Importando...'
                  : `Importar ${parsedCandidates.filter((c) => !(skipDuplicates && c.isDuplicate)).length} alumnos`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
