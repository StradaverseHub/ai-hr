/**
 * Board 4972accf (API Builder, stage 1) — sealing for API Builder secrets and run bodies, with a key of its own.
 *
 * The plan asks for a key separated by purpose from the AI provider keys: this key is derived from the same
 * installation passphrase (AI_CONFIG_SECRET, which the web and the worker already hold) with a different scrypt salt,
 * so a value sealed here never opens with the AI key and an AI key value never opens here, whatever the AAD.
 * AES-256-GCM, a fresh 12-byte IV per seal, the 16-byte tag, and additional authenticated data naming the purpose and
 * the row (core/api-builder/secrets.ts). Fail closed: without a usable passphrase nothing is sealed or opened, and the
 * screens say that secret storage is off. Replacing the passphrase means entering the sign-in secrets again (the
 * sealed values no longer open; nothing is sent with a secret that does not open).
 *
 * Token layout (base64url): [version 0xA1][IV 12][tag 16][ciphertext]. Never log a secret, the key, the IV or the tag.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';

const VERSION = 0xa1;
const IV_LEN = 12, TAG_LEN = 16, KEY_LEN = 32;
const PASSPHRASE_ENV = 'AI_CONFIG_SECRET';
const MIN_PASSPHRASE_LEN = 16;
const SALT = Buffer.from('ai-hr.api-builder.secret-box.v1', 'utf8');
const SCRYPT_PARAMS = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

export class SecretBoxError extends Error {
  constructor(message: string) { super(message); this.name = 'SecretBoxError'; }
}

const passphrase = () => {
  const value = process.env[PASSPHRASE_ENV]?.trim();
  return value && value.length >= MIN_PASSPHRASE_LEN ? value : undefined;
};

/** Whether secrets can be stored on this installation (gate the secret fields and Run now on it). */
export function secretBoxReady(): boolean { return Boolean(passphrase()); }

let cached: { pass: string; key: Buffer } | null = null;
function key(): Buffer {
  const pass = passphrase();
  if (!pass) throw new SecretBoxError('API Builder secret storage is off: AI_CONFIG_SECRET is unset or too short.');
  if (cached?.pass !== pass) cached = { pass, key: scryptSync(pass, SALT, KEY_LEN, SCRYPT_PARAMS) };
  return cached.key;
}

export function seal(plaintext: string, aad: string): string {
  if (typeof plaintext !== 'string' || !plaintext.length) throw new TypeError('seal expects a non-empty value.');
  const iv = randomBytes(IV_LEN);
  const cipher = createCipheriv('aes-256-gcm', key(), iv, { authTagLength: TAG_LEN });
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const body = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function open(token: string, aad: string): string {
  const raw = Buffer.from(token ?? '', 'base64url');
  if (raw.length < 1 + IV_LEN + TAG_LEN || raw[0] !== VERSION) throw new SecretBoxError('Sealed value unreadable.');
  const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(1, 1 + IV_LEN), { authTagLength: TAG_LEN });
  decipher.setAAD(Buffer.from(aad, 'utf8'));
  decipher.setAuthTag(raw.subarray(1 + IV_LEN, 1 + IV_LEN + TAG_LEN));
  try {
    return Buffer.concat([decipher.update(raw.subarray(1 + IV_LEN + TAG_LEN)), decipher.final()]).toString('utf8');
  } catch {
    throw new SecretBoxError('Sealed value does not open: changed, moved, or sealed under another key.');
  }
}
