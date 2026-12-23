# TC-ERP — Session handoff (continuidad entre chats)

**Última actualización:** 2026-12-04  
**Auditoría tokens:** [CURSOR-TOKEN-OPTIMIZATION-AUDIT.md](./CURSOR-TOKEN-OPTIMIZATION-AUDIT.md)

---

## Checkpoint activo

| Campo | Valor |
|-------|--------|
| **Módulo** | Taller P1 idempotencia + **Security Gate cerrado** |
| **Rama** | `audit/architecture-integrity-2026-10-29` |
| **RC funcional** | `a58583a` |
| **Security gate** | `npm run test:qa:workshop-p1-security` **11/11**; commit local `test(security): close workshop P1 pre-production security gate` |
| **Migraciones** | **Ninguna nueva** — RPC 289 existente |

### Hecho

- PG **42/42**; QA idempotencia **7/7**
- Security G2 **11/11** (JWT expirado, cookie≡Bearer, cross-user key, revocación, rechazos sin audit)
- Backlog SEC-001..005 en audit taller §12

### Próximo paso operativo

1. Autorización explícita de **push/deploy** (no ejecutado en gate)  
2. Aceptación Operaciones **G4 parcial** (SEC-004)  
3. SQL solo lectura §10 audit si aplica  

### Archivo clave

- [TC-ERP-WORKSHOP-IDEMPOTENCY-VALIDATION.md](../audits/TC-ERP-WORKSHOP-IDEMPOTENCY-VALIDATION.md)

---

## Cómo usar

1. Al cerrar hilo: actualizar checkpoint (5 min).
2. Chat nuevo: @ `SESSION-HANDOFF.md` + audit taller.
3. Un chat = un módulo.

## Puntos de control (CP)

| CP | Nombre | Cuándo |
|----|--------|--------|
| **CP0** | Scope | Módulo elegido |
| **CP1** | Diagnóstico | `docs/audits/...` |
| **CP2** | UX operativa | Taller / idempotencia |
| **CP3** | Pruebas | Vitest / PG / QA script |
| **CP4** | Seguridad | Sin prod sin OK |
| **CP5** | Handoff | Este archivo |