# TC-ERP-DSP-PALLET-001 — Candidato de liberación

**Dictamen:** **`RELEASE_CANDIDATE_READY`** (local, sin deploy)  
**Rama:** `feature/dsp-pallet-001`  
**Evidencia:** `artifacts/tc-erp-dsp-pallet-001-release-candidate.json`

## Gates

| Gate | Dictamen | Notas |
|------|----------|--------|
| G1 | PASS | vía G4 |
| G2 | `G2_PASS` @ `f2fa16e7` | Congelado; no recertificado |
| G3 | `G3_PASS` | Outbound + despacho `unit_pallet` |
| G4 | `G4_PASS` | Integral |
| G5 | `RELEASE_CANDIDATE_READY` | ESLint superficie tarima |

## Entorno verificado

| Item | Valor |
|------|--------|
| Listener BUILD | `scripts/qa/dsp-pallet-verify-build-listener.mts` → `artifacts/tc-erp-dsp-pallet-001-build-listener-verify.json` |
| Supabase | `tc-erp-isolated-verify` · API `54331` · DB `54332` |
| Migraciones módulo | `341`–`343` |
| Flags | `DSP_PALLET_UNIT_BOX_V1`, `NEXT_PUBLIC_DSP_PALLET_UNIT_BOX_V1`, `USE_RLS_READS`, `AUTHZ_ENFORCE` |

## Fuera de alcance (explícito)

No producción · no push · no merge · no deploy Vercel · `:3000` operativo intacto.