import type { OperationalRole } from '@/shared/authz/roleGuard';

export const LAB_GATE_POLICY_ROLES_READ: OperationalRole[] = ['admin', 'supervisor', 'gerencia'];
export const LAB_GATE_POLICY_ROLES_WRITE: OperationalRole[] = ['admin'];
export const LAB_GATE_POLICY_ROLES_TOGGLE: OperationalRole[] = ['admin'];
export const LAB_GATE_POLICY_ROLES_AUDIT: OperationalRole[] = ['admin', 'supervisor'];