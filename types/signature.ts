// E-signatures (2026-12). The image lives in Storage at
// signatures/{uid}/{signatureId}.png — create-only, so a file once signed with
// never changes (storage.rules). Keep in step with the admin repo's
// src/types/signature.ts.

// employees/{uid}.signature — the person's current signature. Set once from
// the pad when they first submit/approve without one; replaced later only from
// the profile while adminSettings/employeeSelfEdit is on (firestore.rules
// employeeSignatureOk).
export interface EmployeeSignature {
  path: string
  signatureId: string
  source: 'draw' | 'upload'
  updatedAt: string // ISO
}

// Copied onto a request (requesterSignature) or an approval step
// (approvals[i].signature) at the moment of signing. firestore.rules only
// accept a path under the writer's own signatures/{uid}/.
export interface SignatureStamp {
  path: string
  signerUid: string
  name: string
  signedAt: string // ISO
}
