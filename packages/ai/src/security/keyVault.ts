import type {
  EncryptedSecretEnvelope,
  ExternalKmsAdapter,
  KeyVaultMode,
} from '@aigen-designer/types';

export const VAULT_STORAGE_KEY = 'aigen-ai-vault';
export const VAULT_META_KEY = 'aigen-ai-vault-meta';
export const ENVELOPE_PREFIX = 'EKEY_v1:';
const PBKDF2_ITERATIONS = 210_000;
const IDB_NAME = 'aigen-ai-keyvault';
const IDB_STORE = 'keys';
const IDB_DEVICE_KEY_ID = 'device-aes-gcm-256';

interface VaultStoreData {
  entries: Record<string, string>;
}

interface VaultMeta {
  mode: Exclude<KeyVaultMode, 'proxy'>;
  /** 口令校验标记（加密后的固定哨兵文本，用于提前验证口令） */
  verifier?: string;
}

export interface KeyVaultOptions {
  /** 测试或自定义环境下注入的 device CryptoKey 存储 */
  deviceKeyStore?: {
    load: () => Promise<CryptoKey | null>;
    save: (key: CryptoKey) => Promise<void>;
  };
  /** 企业 KMS 加密适配器 */
  externalKms?: ExternalKmsAdapter;
  /** 存储后端（默认 localStorage） */
  storage?: Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>;
}

const VERIFIER_PLAINTEXT = 'aigen-ai-vault-ok:v1';

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('当前运行环境不支持 Web Crypto API，请改用服务端代理模式');
  }
  return subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCodePoint(bytes[i]);
  }
  return globalThis.btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.codePointAt(i) ?? 0;
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
}

function createMemoryStorage(): Pick<
  Storage,
  'getItem' | 'removeItem' | 'setItem'
> {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function createIndexedDbDeviceKeyStore() {
  let memoryFallback: CryptoKey | null = null;

  const openDb = (): Promise<IDBDatabase | null> => {
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.addEventListener('success', () => resolve(req.result));
        req.addEventListener('error', () => resolve(null));
      } catch {
        resolve(null);
      }
    });
  };

  return {
    async load(): Promise<CryptoKey | null> {
      const db = await openDb();
      if (!db) return memoryFallback;
      return new Promise((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const req = tx.objectStore(IDB_STORE).get(IDB_DEVICE_KEY_ID);
          req.addEventListener('success', () => {
            db.close();
            resolve((req.result as CryptoKey | undefined) ?? null);
          });
          req.addEventListener('error', () => {
            db.close();
            resolve(null);
          });
        } catch {
          db.close();
          resolve(null);
        }
      });
    },
    async save(key: CryptoKey): Promise<void> {
      const db = await openDb();
      if (!db) {
        memoryFallback = key;
        return;
      }
      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          tx.objectStore(IDB_STORE).put(key, IDB_DEVICE_KEY_ID);
          tx.addEventListener('complete', () => {
            db.close();
            resolve();
          });
          tx.addEventListener('error', () => {
            db.close();
            memoryFallback = key;
            resolve();
          });
        } catch {
          db.close();
          memoryFallback = key;
          resolve();
        }
      });
    },
  };
}

/**
 * 解析并校验 EKEY_v1: 密文信封
 */
export function parseSecretEnvelope(value: string): EncryptedSecretEnvelope {
  if (!value.startsWith(ENVELOPE_PREFIX)) {
    throw new Error('无效的加密密钥格式（缺少 EKEY_v1: 前缀）');
  }
  const raw = value.slice(ENVELOPE_PREFIX.length);
  const parsed = JSON.parse(raw) as EncryptedSecretEnvelope;
  if (
    !parsed ||
    parsed.version !== 1 ||
    parsed.alg !== 'AES-GCM' ||
    typeof parsed.iv !== 'string' ||
    typeof parsed.ct !== 'string'
  ) {
    throw new Error('无效的加密密钥信封结构');
  }
  return parsed;
}

export function isEncryptedSecret(value: string | undefined): boolean {
  return typeof value === 'string' && value.startsWith(ENVELOPE_PREFIX);
}

/**
 * API Key 加密保险库：
 * - device-key：Web Crypto AES-GCM-256 + IndexedDB 不可导出 CryptoKey（默认 BYOK 开箱即用）
 * - passphrase：PBKDF2-SHA256 (210,000 次迭代) 派生密钥加密，口令密钥仅驻留内存
 * - external-kms：对接企业 KMS/加密网关回调
 * 所有落盘数据均为 EKEY_v1: 密文信封，localStorage 中零明文。
 */
export class KeyVault {
  private deviceKey: CryptoKey | null = null;
  private readonly deviceKeyStore: NonNullable<
    KeyVaultOptions['deviceKeyStore']
  >;
  private readonly externalKms?: ExternalKmsAdapter;
  private readonly listeners = new Set<() => void>();
  private readonly memoryPlaintextCache = new Map<string, string>();
  private passphraseKey: CryptoKey | null = null;
  private passphraseSalt: null | Uint8Array = null;
  private readonly storage: Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>;

  constructor(options: KeyVaultOptions = {}) {
    this.externalKms = options.externalKms;
    this.deviceKeyStore =
      options.deviceKeyStore ?? createIndexedDbDeviceKeyStore();
    this.storage =
      options.storage ??
      (globalThis.localStorage === undefined
        ? createMemoryStorage()
        : globalThis.localStorage);
  }

  /**
   * 修改口令并重加密全部密钥
   */
  async changePassphrase(
    oldPassphrase: string,
    newPassphrase: string,
  ): Promise<void> {
    const unlocked = await this.unlockWithPassphrase(oldPassphrase);
    if (!unlocked) {
      throw new Error('原口令不正确');
    }
    await this.enablePassphraseMode(newPassphrase);
  }

  /**
   * 清空全部已存储密钥
   */
  clearAll(): void {
    this.storage.removeItem(VAULT_STORAGE_KEY);
    this.memoryPlaintextCache.clear();
    this.notify();
  }

  deleteSecret(id: string): void {
    const store = this.readStore();
    delete store.entries[id];
    this.writeStore(store);
    this.memoryPlaintextCache.delete(id);
    this.notify();
  }

  /**
   * 启用或初始化口令保险库（若已有密文，自动从旧模式重加密）
   */
  async enablePassphraseMode(passphrase: string): Promise<void> {
    if (!passphrase || passphrase.length < 6) {
      throw new Error('保险库口令长度至少为 6 位');
    }
    const oldSecrets = await this.exportAllDecryptedSafe();
    const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
    const derivedKey = await this.derivePassphraseKey(passphrase, salt);
    this.passphraseKey = derivedKey;
    this.passphraseSalt = salt;

    const verifier = await this.encryptAesGcm(
      VERIFIER_PLAINTEXT,
      derivedKey,
      'passphrase',
      salt,
    );
    this.writeMeta({ mode: 'passphrase', verifier });

    const nextStore: VaultStoreData = { entries: {} };
    for (const [id, secret] of Object.entries(oldSecrets)) {
      nextStore.entries[id] = await this.encryptAesGcm(
        secret,
        derivedKey,
        'passphrase',
        salt,
      );
      this.memoryPlaintextCache.set(id, secret);
    }
    this.writeStore(nextStore);
    this.notify();
  }

  /**
   * 获取脱敏内存密钥清单（供 redactor 兜底替换使用）
   */
  getLoadedSecretsForRedaction(): string[] {
    return Array.from(this.memoryPlaintextCache.values());
  }

  getMode(): Exclude<KeyVaultMode, 'proxy'> {
    const meta = this.readMeta();
    if (meta?.mode) return meta.mode;
    return this.externalKms ? 'external-kms' : 'device-key';
  }

  /**
   * 读取当前原始密文信封（用于验证存储安全性，绝不含明文）
   */
  getRawEnvelope(id: string): string | undefined {
    return this.readStore().entries[id];
  }

  /**
   * 读取并解密 API Key（优先返回内存缓存）
   */
  async getSecret(id: string): Promise<string | undefined> {
    if (this.memoryPlaintextCache.has(id)) {
      return this.memoryPlaintextCache.get(id);
    }
    const envelopeStr = this.readStore().entries[id];
    if (!envelopeStr) return undefined;

    const plaintext = await this.decryptEnvelopeString(envelopeStr);
    this.memoryPlaintextCache.set(id, plaintext);
    return plaintext;
  }

  hasPassphraseSetup(): boolean {
    const meta = this.readMeta();
    return Boolean(meta?.mode === 'passphrase' && meta.verifier);
  }

  hasSecret(id: string): boolean {
    return (
      this.memoryPlaintextCache.has(id) || Boolean(this.readStore().entries[id])
    );
  }

  isLocked(): boolean {
    if (this.getMode() !== 'passphrase') return false;
    return this.passphraseKey === null;
  }

  listSecretIds(): string[] {
    return Object.keys(this.readStore().entries);
  }

  /**
   * 锁定保险库：清空内存中的派生密钥与已解密 Key 缓存
   */
  lock(): void {
    this.passphraseKey = null;
    this.memoryPlaintextCache.clear();
    this.notify();
  }

  /**
   * 加密并保存 API Key
   */
  async setSecret(id: string, plaintext: string): Promise<void> {
    const trimmed = plaintext.trim();
    if (!trimmed) {
      this.deleteSecret(id);
      return;
    }
    const mode = this.getMode();
    if (mode === 'passphrase' && !this.passphraseKey) {
      throw new Error('保险库处于锁定状态，请先解锁或设置口令');
    }
    const envelope = await this.encryptWithMode(trimmed, mode);
    const store = this.readStore();
    store.entries[id] = envelope;
    this.writeStore(store);
    this.memoryPlaintextCache.set(id, trimmed);
    this.notify();
  }

  /**
   * 订阅保险库状态变更（保存/删除/清空/锁定/解锁/切换模式），用于驱动 UI 响应式更新
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * 切换回设备密钥模式（需已解锁）并重加密现有密钥
   */
  async switchToDeviceKeyMode(): Promise<void> {
    const oldSecrets = await this.exportAllDecryptedSafe();
    const deviceKey = await this.ensureDeviceKey();
    this.passphraseKey = null;
    this.passphraseSalt = null;
    this.writeMeta({ mode: 'device-key' });

    const nextStore: VaultStoreData = { entries: {} };
    for (const [id, secret] of Object.entries(oldSecrets)) {
      nextStore.entries[id] = await this.encryptAesGcm(
        secret,
        deviceKey,
        'device-key',
      );
      this.memoryPlaintextCache.set(id, secret);
    }
    this.writeStore(nextStore);
    this.notify();
  }

  /**
   * 解锁口令保险库
   */
  async unlockWithPassphrase(passphrase: string): Promise<boolean> {
    const meta = this.readMeta();
    if (!meta?.verifier || meta.mode !== 'passphrase') {
      throw new Error('当前未启用口令保险库');
    }
    const env = parseSecretEnvelope(meta.verifier);
    if (!env.salt) {
      throw new Error('保险库元数据损坏：缺少 salt');
    }
    const salt = base64ToBytes(env.salt);
    const derivedKey = await this.derivePassphraseKey(
      passphrase,
      salt,
      env.iterations ?? PBKDF2_ITERATIONS,
    );
    try {
      const check = await this.decryptAesGcm(env, derivedKey);
      if (check !== VERIFIER_PLAINTEXT) return false;
      this.passphraseKey = derivedKey;
      this.passphraseSalt = salt;
      this.notify();
      return true;
    } catch {
      return false;
    }
  }

  private async decryptAesGcm(
    envelope: EncryptedSecretEnvelope,
    key: CryptoKey,
  ): Promise<string> {
    const subtle = getSubtleCrypto();
    const iv = base64ToBytes(envelope.iv);
    const ct = base64ToBytes(envelope.ct);
    const plainBuf = await subtle.decrypt(
      { iv: toArrayBuffer(iv), name: 'AES-GCM' },
      key,
      toArrayBuffer(ct),
    );
    return new TextDecoder().decode(plainBuf);
  }

  private async decryptEnvelopeString(envelopeStr: string): Promise<string> {
    const env = parseSecretEnvelope(envelopeStr);
    if (env.mode === 'external-kms') {
      if (!this.externalKms) {
        throw new Error('未注入外部 KMS 解密适配器');
      }
      return this.externalKms.decryptSecret(env.iv ? envelopeStr : env.ct);
    }
    if (env.mode === 'passphrase') {
      if (!this.passphraseKey) {
        throw new Error('保险库已锁定，请输入口令解锁');
      }
      return this.decryptAesGcm(env, this.passphraseKey);
    }
    const key = await this.ensureDeviceKey();
    return this.decryptAesGcm(env, key);
  }

  private async derivePassphraseKey(
    passphrase: string,
    salt: Uint8Array,
    iterations = PBKDF2_ITERATIONS,
  ): Promise<CryptoKey> {
    const subtle = getSubtleCrypto();
    const baseKey = await subtle.importKey(
      'raw',
      new TextEncoder().encode(passphrase),
      'PBKDF2',
      false,
      ['deriveKey'],
    );
    return subtle.deriveKey(
      {
        hash: 'SHA-256',
        iterations,
        name: 'PBKDF2',
        salt: toArrayBuffer(salt),
      },
      baseKey,
      { length: 256, name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt'],
    );
  }

  private async encryptAesGcm(
    plaintext: string,
    key: CryptoKey,
    mode: 'device-key' | 'passphrase',
    salt?: Uint8Array,
  ): Promise<string> {
    const subtle = getSubtleCrypto();
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const encoded = new TextEncoder().encode(plaintext);
    const cipherBuf = await subtle.encrypt(
      { iv: toArrayBuffer(iv), name: 'AES-GCM' },
      key,
      encoded,
    );
    const envelope: EncryptedSecretEnvelope = {
      alg: 'AES-GCM',
      ct: bytesToBase64(new Uint8Array(cipherBuf)),
      iv: bytesToBase64(iv),
      mode,
      version: 1,
      ...(mode === 'passphrase' && salt
        ? {
            iterations: PBKDF2_ITERATIONS,
            kdf: 'PBKDF2-SHA256' as const,
            salt: bytesToBase64(salt),
          }
        : {}),
    };
    return `${ENVELOPE_PREFIX}${JSON.stringify(envelope)}`;
  }

  private async encryptWithMode(
    plaintext: string,
    mode: Exclude<KeyVaultMode, 'proxy'>,
  ): Promise<string> {
    if (mode === 'external-kms') {
      if (!this.externalKms) {
        throw new Error('未注入外部 KMS 加密适配器');
      }
      const cipher = await this.externalKms.encryptSecret(plaintext);
      return isEncryptedSecret(cipher)
        ? cipher
        : `${ENVELOPE_PREFIX}${JSON.stringify({
            alg: 'AES-GCM',
            ct: cipher,
            iv: '',
            mode: 'external-kms',
            version: 1,
          } satisfies EncryptedSecretEnvelope)}`;
    }
    if (mode === 'passphrase') {
      if (!this.passphraseKey || !this.passphraseSalt) {
        throw new Error('口令保险库未解锁');
      }
      return this.encryptAesGcm(
        plaintext,
        this.passphraseKey,
        'passphrase',
        this.passphraseSalt,
      );
    }
    const key = await this.ensureDeviceKey();
    return this.encryptAesGcm(plaintext, key, 'device-key');
  }

  private async ensureDeviceKey(): Promise<CryptoKey> {
    if (this.deviceKey) return this.deviceKey;
    const loaded = await this.deviceKeyStore.load();
    if (loaded) {
      this.deviceKey = loaded;
      return loaded;
    }
    const subtle = getSubtleCrypto();
    const generated = await subtle.generateKey(
      { length: 256, name: 'AES-GCM' },
      false,
      ['encrypt', 'decrypt'],
    );
    await this.deviceKeyStore.save(generated);
    this.deviceKey = generated;
    return generated;
  }

  private async exportAllDecryptedSafe(): Promise<Record<string, string>> {
    const store = this.readStore();
    const out: Record<string, string> = {};
    for (const id of Object.keys(store.entries)) {
      const value = await this.getSecret(id);
      if (value) out[id] = value;
    }
    return out;
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private readMeta(): null | VaultMeta {
    try {
      const raw = this.storage.getItem(VAULT_META_KEY);
      return raw ? (JSON.parse(raw) as VaultMeta) : null;
    } catch {
      return null;
    }
  }

  private readStore(): VaultStoreData {
    try {
      const raw = this.storage.getItem(VAULT_STORAGE_KEY);
      if (!raw) return { entries: {} };
      const parsed = JSON.parse(raw) as VaultStoreData;
      return parsed && typeof parsed.entries === 'object'
        ? parsed
        : { entries: {} };
    } catch {
      return { entries: {} };
    }
  }

  private writeMeta(meta: VaultMeta): void {
    this.storage.setItem(VAULT_META_KEY, JSON.stringify(meta));
  }

  private writeStore(store: VaultStoreData): void {
    this.storage.setItem(VAULT_STORAGE_KEY, JSON.stringify(store));
  }
}
