/**
 * Especificación de pruebas de seguridad TDD (Phase 0) para firestore.rules.
 * Documenta los 12 vectores de ataque "Dirty Dozen" y sus expectativas de PERMISSION_DENIED.
 */

export const DIRTY_DOZEN_SECURITY_CASES = [
  {
    name: '1. Shadow Field Injection en instruments',
    path: 'instruments/ins_evil_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'keys().hasOnly(...) bloquea campos extra como isAdmin.',
  },
  {
    name: '2. Identity Spoofing en groups',
    path: 'groups/grp_evil_2',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'teacherId != request.auth.uid es rechazado por isValidGroup().',
  },
  {
    name: '3. Unverified Email Write',
    path: 'instruments/ins_unverified',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'isVerified() exige request.auth.token.email_verified == true.',
  },
  {
    name: '4. Path ID Poisoning',
    path: 'groups/' + 'a'.repeat(180),
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'isValidId() limita los IDs a 1..128 caracteres ^[a-zA-Z0-9_\\-]+$.',
  },
  {
    name: '5. Orphan Student Write en grupo ajeno',
    path: 'groups/grp_other_teacher/students/stu_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'Master Gate valida get(groups/groupId).data.teacherId == request.auth.uid.',
  },
  {
    name: '6. Blanket Collection Scraping en sessions',
    path: 'sessions',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    reason: 'allow list exige isVerified() && existing().teacherId == request.auth.uid.',
  },
  {
    name: '7. PIN Leakage Read',
    path: 'sessions/ses_1/private/pin',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    reason: 'Solo el docente propietario de la sesión puede leer /private/pin.',
  },
  {
    name: '8. Self-Assessment Bypass en sesión peer',
    path: 'sessions/ses_peer/submissions/sub_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'Regla exige evaluatorId != targetStudentId cuando evaluationType == peer.',
  },
  {
    name: '9. Teacher Mode Spoofing',
    path: 'sessions/ses_1/submissions/sub_teacher_fake',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'evaluationType == teacher requiere isVerified() y coincidencia con teacherId.',
  },
  {
    name: '10. Wrong PIN Submission',
    path: 'sessions/ses_pin/submissions/sub_wrong_pin',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'accessPinAttempt debe coincidir con /sessions/{id}/private/pin.',
  },
  {
    name: '11. Inactive Session Submission',
    path: 'sessions/ses_closed/submissions/sub_late',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'get(sessions/sessionId).data.isActive == true es obligatorio.',
  },
  {
    name: '12. Score / Timestamp Tampering & Update',
    path: 'sessions/ses_1/submissions/sub_tamper',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    reason: 'allow update: if false en submissions; create valida rangos y request.time.',
  },
] as const;
