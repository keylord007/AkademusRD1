# Especificación de Seguridad — Eduflow

## 1. Invariantes de Datos y Relaciones Maestras
- **Administrador inicial**: `KeylorDominguez@gmail.com` con `email_verified == true`, más documentos en `/admins/{uid}`.
- **Personal autorizado**: `isAdmin()` o existencia en `/staffAccess/{uid}`.
- **Aislamiento de familias (Tutores / Alumnos)**: Solo pueden leer (`get` y `list`) registros en `students`, `attendanceRecords`, `gradeEntries` y `recoveries` donde `resource.data.tutorEmail` o `resource.data.studentEmail` coincida con `request.auth.token.email.lower()` y `email_verified == true`.
- **PII del personal (`/staff`)**: Solo accesible por `isAdmin()`.
- **Perfiles (`/users/{uid}`)**: Solo accesibles por el propietario (`uid == request.auth.uid`) o `isAdmin()`. El campo `role` está restringido a `'family'` para impedir autoescalado.
- **Integridad de referencias**: `grades.levelId`, `sections.gradeId`, `students.sectionId`, `attendanceRecords.studentId`, `gradeEntries.studentId` y `recoveries.studentId` validan `exists(...)` en la creación.
- **Integridad temporal e inmutabilidad**: `createdAt == request.time`, `updatedAt == request.time`, `ownerId == request.auth.uid` en creación e inmutables en actualización.

## 2. Payloads de Prueba ("Dirty Dozen")
1. **Shadow Field en Student**: `{ ..., "isAdmin": true }` → `PERMISSION_DENIED` (`hasOnly`).
2. **Owner Spoofing en Level**: `{ ..., "ownerId": "otro_uid" }` → `PERMISSION_DENIED`.
3. **Email no verificado de Admin**: `token.email = "KeylorDominguez@gmail.com", email_verified = false` → `PERMISSION_DENIED`.
4. **Autoescalado de rol en UserProfile**: `{ ..., "role": "admin" }` → `PERMISSION_DENIED`.
5. **Lectura PII cruzada de estudiante**: tutor B intenta `get /students/alumnoA` → `PERMISSION_DENIED`.
6. **Listado global sin filtro por tutor**: tutor ejecuta `list /gradeEntries` sin `where('tutorEmail', '==', ...)` → `PERMISSION_DENIED`.
7. **ID poisoning**: `create /levels/{string_150_chars}` → `PERMISSION_DENIED` (`isValidId`).
8. **Nota fuera de rango**: `finalScore: 150` en `gradeEntries` → `PERMISSION_DENIED`.
9. **Logo sobredimensionado**: `logoDataUrl` > 180000 chars en `settings/school` → `PERMISSION_DENIED`.
10. **Fecha inválida en asistencia**: `date: "25/12/2026"` → `PERMISSION_DENIED` (`pattern`).
11. **Mutación de campo inmutable**: `update` intentando cambiar `createdAt` o `ownerId` → `PERMISSION_DENIED`.
12. **Estado inválido en recuperación**: `status: "Cerrado"` fuera del enum → `PERMISSION_DENIED`.
