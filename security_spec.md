# Especificación de Seguridad Firestore (Phase 0 TDD)

## 1. Invariantes de Datos
1. **Aislamiento de PII del docente**: Solo el propietario (`request.auth.uid == userId`) con correo verificado puede leer o escribir `/users/{userId}`.
2. **Propiedad estricta de grupos e instrumentos**: Solo el docente propietario (`teacherId == request.auth.uid`) con correo verificado puede listar, leer, crear, modificar o eliminar sus `/groups/{groupId}`, `/groups/{groupId}/students/{studentId}` y `/instruments/{instrumentId}`.
3. **Master Gate en subcolecciones**: Todo acceso a `/groups/{groupId}/students/{studentId}` valida que el documento padre `/groups/{groupId}` existe y pertenece a `request.auth.uid`.
4. **Acceso por QR sin fuga de datos**: `/sessions/{sessionId}` permite `get` individual únicamente cuando `isActive == true` (usando el ID aleatorio del QR), nunca `list` sin autenticación de propietario. No contiene correos ni PII de alumnos ni el PIN privado.
5. **Aislamiento del PIN de acceso**: El PIN se almacena exclusivamente en `/sessions/{sessionId}/private/pin` (legible solo por el docente propietario).
6. **Integridad de envíos (`submissions`)**: Un envío solo puede crearse si la sesión padre existe, está activa, el `teacherId` y `mode` coinciden con la sesión padre, el PIN coincide cuando `requireAccessPin == true`, y las reglas de modalidad (`self`: evaluador == evaluado; `peer`: evaluador != evaluado; `teacher`: solo docente dueño) se cumplen. Ningún alumno puede leer, modificar ni eliminar envíos.

## 2. "Dirty Dozen" Payloads Maliciosos (Deben devolver PERMISSION_DENIED)
1. **Shadow Field Injection**: Crear un instrumento incluyendo `isAdmin: true`.
2. **Identity Spoofing**: Crear un grupo con `teacherId` distinto a `request.auth.uid`.
3. **Unverified Email Write**: Crear un instrumento con `email_verified: false`.
4. **Path ID Poisoning**: Crear un grupo con `groupId` de 200 caracteres o caracteres inválidos (`../../admin`).
5. **Orphan Student Write**: Crear un alumno en `/groups/{groupId}/students/{id}` donde el grupo padre pertenece a otro docente.
6. **Blanket Collection Scraping**: Ejecutar `list` sobre `/sessions` sin filtro o como usuario no propietario.
7. **PIN Leakage Read**: Intentar leer `/sessions/{sessionId}/private/pin` como alumno o docente distinto.
8. **Self-Assessment Mode Bypass**: Enviar una evaluación en sesión `mode: 'peer'` donde `evaluatorId == targetStudentId`.
9. **Teacher Mode Spoofing**: Enviar una evaluación en sesión `mode: 'teacher'` sin estar autenticado como el docente propietario.
10. **Wrong PIN Submission**: Enviar una evaluación en sesión con `requireAccessPin: true` y `accessPinAttempt` incorrecto.
11. **Inactive Session Submission**: Enviar una evaluación a una sesión con `isActive: false`.
12. **Score / Timestamp Tampering**: Enviar una evaluación con `totalScore: 999999` o `createdAt` distinto a `request.time`, o intentar `update` sobre un envío ya registrado.
