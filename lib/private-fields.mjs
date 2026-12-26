import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// SQLite sees only authenticated ciphertext for Discord data and message text.
// Each database field binds the purpose and its owning registration as AAD.
export class PrivateFields {
  #key;

  constructor(filename, storageKey) {
    if (filename === ':memory:' && storageKey === undefined) {
      this.#key = randomBytes(32);
    } else {
      if (typeof storageKey !== 'string' || !/^[0-9a-f]{64}$/i.test(storageKey)) {
        throw new Error('Invalid storage key');
      }
      this.#key = Buffer.from(storageKey, 'hex');
    }
  }

  seal(purpose, value) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.#key, iv);
    cipher.setAAD(Buffer.from('cordette-v1/' + purpose));
    const bytes = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), bytes]);
  }

  open(purpose, data) {
    if (data.length < 29) throw new Error('Invalid record');
    const cipher = createDecipheriv('aes-256-gcm', this.#key, data.subarray(0, 12), {authTagLength:16});
    cipher.setAAD(Buffer.from('cordette-v1/' + purpose));
    cipher.setAuthTag(data.subarray(12, 28));
    const bytes = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]);
    return JSON.parse(bytes.toString('utf8'));
  }
}
