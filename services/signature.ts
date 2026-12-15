// ** third party
import { doc, getDoc, updateDoc } from 'firebase/firestore'
import { getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage'

// ** config / utils / types / hooks
import { db, storage } from '@/lib/firebase'
import type { EmployeeSignature, SignatureStamp } from '@/types/signature'

// Storage path of a signature file. Ids are hex only, matching the
// storage.rules / firestore.rules pattern [A-Za-z0-9_-]+.png.
export function signaturePath(uid: string, signatureId: string): string {
  return `signatures/${uid}/${signatureId}.png`
}

function newSignatureId(): string {
  return crypto.randomUUID().replace(/-/g, '')
}

export async function fetchMySignature(uid: string): Promise<EmployeeSignature | null> {
  const snap = await getDoc(doc(db, 'employees', uid))
  const sig = snap.data()?.signature as EmployeeSignature | undefined
  return sig?.path ? sig : null
}

// Uploads a new file (never overwrites — storage.rules are create-only) and
// points employees/{uid}.signature at it. firestore.rules allow this when the
// person has no signature yet, or adminSettings/employeeSelfEdit is on.
export async function saveMySignature(
  uid: string,
  png: Blob,
  source: EmployeeSignature['source'],
): Promise<EmployeeSignature> {
  const signatureId = newSignatureId()
  const path = signaturePath(uid, signatureId)
  await uploadBytes(storageRef(storage, path), png, { contentType: 'image/png' })
  const signature: EmployeeSignature = {
    path,
    signatureId,
    source,
    updatedAt: new Date().toISOString(),
  }
  await updateDoc(doc(db, 'employees', uid), { signature })
  return signature
}

export function signatureDownloadUrl(path: string): Promise<string> {
  return getDownloadURL(storageRef(storage, path))
}

// What goes on a request / approval step at the moment of signing.
export function signatureStamp(
  signature: EmployeeSignature,
  signerUid: string,
  name: string,
): SignatureStamp {
  return { path: signature.path, signerUid, name, signedAt: new Date().toISOString() }
}
