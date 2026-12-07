// Encryption of the Activity files (owner, 7 Dec 2026: "make it so that only I can see the team activity").
//
// The Activity folder sits in the team's SharePoint folder, which every coworker can open, so each copy of Web GIS
// encrypts its own record before writing it there:
//   - a fresh AES-256-GCM key for every write encrypts the record;
//   - that key is wrapped with the owner's RSA public key (RSA-OAEP, SHA-256), which ships in the install set;
//   - only the owner's computer has the private key (tools/make-activity-key.mjs; kept outside OneDrive and the repo).
// The file's own name (e.g. "jane.citizen.json") is bound in as additional data, so a file copied to another person's
// name does not open. A copy can write only its own file and can never read anyone's, its own included.
//
// tools/coworker/installer.mjs has a copy of encryptActivity (the installer runs on its own, from the install set);
// app/server/test/activity.test.ts checks the two produce files this module opens.
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, privateDecrypt, publicEncrypt, randomBytes, constants } from 'node:crypto';

export const ACTIVITY_ALG = 'RSA-OAEP-256+A256GCM';
export const ACTIVITY_KIND = 'webgis-activity-encrypted';

export interface ActivityEnvelope {
  schema: 1;
  kind: typeof ACTIVITY_KIND;
  alg: typeof ACTIVITY_ALG;
  /** First 16 hex characters of the SHA-256 of the public key (which key pair it was written for). */
  keyId: string;
  /** The AES key, wrapped with the public key (base64). */
  key: string;
  iv: string;
  tag: string;
  data: string;
}

/** Which key pair a public key belongs to (also works from the private key). */
export function activityKeyId(pem: string): string {
  const pub = /PRIVATE KEY/.test(pem) ? createPublicKey(createPrivateKey(pem)) : createPublicKey(pem);
  return createHash('sha256').update(pub.export({ type: 'spki', format: 'der' })).digest('hex').slice(0, 16);
}

const aad = (fileName: string): Buffer => Buffer.from(`webgis-activity|${fileName.toLowerCase()}`, 'utf8');

/** The record, encrypted for the owner's public key, to be written as `fileName` (its base name). */
export function encryptActivity(publicKeyPem: string, fileName: string, value: unknown): ActivityEnvelope {
  const key = randomBytes(32);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(fileName));
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
  const wrapped = publicEncrypt({ key: publicKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
  return {
    schema: 1,
    kind: ACTIVITY_KIND,
    alg: ACTIVITY_ALG,
    keyId: activityKeyId(publicKeyPem),
    key: wrapped.toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
}

/** Whether a parsed file looks like an encrypted Activity file. */
export function isActivityEnvelope(v: unknown): v is ActivityEnvelope {
  if (!v || typeof v !== 'object') return false;
  const e = v as Record<string, unknown>;
  return e.kind === ACTIVITY_KIND && e.alg === ACTIVITY_ALG && ['key', 'iv', 'tag', 'data'].every((k) => typeof e[k] === 'string');
}

/** The record inside an encrypted file; throws when the key, the file name or the contents do not match. */
export function decryptActivity(privateKeyPem: string, fileName: string, envelope: unknown): unknown {
  if (!isActivityEnvelope(envelope)) throw new Error('not an encrypted Activity file');
  const key = privateDecrypt({ key: privateKeyPem, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(envelope.key, 'base64'));
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'));
  decipher.setAAD(aad(fileName));
  decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'));
  const text = Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()]).toString('utf8');
  return JSON.parse(text);
}
