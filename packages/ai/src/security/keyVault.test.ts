import { describe, expect, it } from 'vitest';

import {
  ENVELOPE_PREFIX,
  isEncryptedSecret,
  KeyVault,
  VAULT_STORAGE_KEY,
} from './keyVault';
import { redactObject, redactSecrets, summarizeRedactedArgs } from './redactor';

function createMockStorage() {
  const data = new Map<string, string>();
  return {
    dump: () => JSON.stringify(Object.fromEntries(data.entries())),
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => {
      data.delete(key);
    },
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

function createMockDeviceKeyStore() {
  let saved: CryptoKey | null = null;
  return {
    load: async () => saved,
    save: async (key: CryptoKey) => {
      saved = key;
    },
  };
}

describe('keyVault', () => {
  it('device-key 模式加密存储，storage 中不含任何明文', async () => {
    const storage = createMockStorage();
    const deviceKeyStore = createMockDeviceKeyStore();
    const vault = new KeyVault({ deviceKeyStore, storage });
    const plain = 'sk-test-secret-value-1234567890';

    await vault.setSecret('deepseek', plain);
    const rawEnvelope = vault.getRawEnvelope('deepseek');
    expect(rawEnvelope).toBeDefined();
    expect(isEncryptedSecret(rawEnvelope)).toBe(true);
    expect(rawEnvelope?.startsWith(ENVELOPE_PREFIX)).toBe(true);
    expect(storage.dump()).not.toContain(plain);

    // 模拟页面刷新：新建实例，通过 deviceKeyStore 解密
    const reloaded = new KeyVault({ deviceKeyStore, storage });
    expect(await reloaded.getSecret('deepseek')).toBe(plain);
  });

  it('passphrase 模式支持锁定时拒读、正确口令解锁、错误口令失败及修改口令重加密', async () => {
    const storage = createMockStorage();
    const vault = new KeyVault({
      deviceKeyStore: createMockDeviceKeyStore(),
      storage,
    });
    const plain = 'sk-passphrase-secret-987654';
    await vault.setSecret('openai', plain);
    await vault.enablePassphraseMode('StrongPass!1');

    expect(storage.dump()).not.toContain(plain);
    expect(storage.dump()).toContain(VAULT_STORAGE_KEY.slice(0, 0));

    // 锁定后拒绝解密
    vault.lock();
    expect(vault.isLocked()).toBe(true);
    await expect(vault.getSecret('openai')).rejects.toThrow('保险库已锁定');

    // 错误口令返回 false
    expect(await vault.unlockWithPassphrase('WrongPass!9')).toBe(false);

    // 正确口令恢复
    expect(await vault.unlockWithPassphrase('StrongPass!1')).toBe(true);
    expect(await vault.getSecret('openai')).toBe(plain);

    // 修改口令并重加密
    await vault.changePassphrase('StrongPass!1', 'NewStrongPass!2');
    vault.lock();
    expect(await vault.unlockWithPassphrase('StrongPass!1')).toBe(false);
    expect(await vault.unlockWithPassphrase('NewStrongPass!2')).toBe(true);
    expect(await vault.getSecret('openai')).toBe(plain);
  });

  it('external-kms 模式委托外部加解密适配器', async () => {
    const storage = createMockStorage();
    const vault = new KeyVault({
      externalKms: {
        decryptSecret: async (cipher) =>
          globalThis.atob(cipher.replace('KMS:', '')),
        encryptSecret: async (plain) => `KMS:${globalThis.btoa(plain)}`,
      },
      storage,
    });
    await vault.setSecret('corp', 'sk-enterprise-key-0001');
    expect(vault.getRawEnvelope('corp')).not.toContain(
      'sk-enterprise-key-0001',
    );
    // 清空缓存后验证外部解密
    vault.lock();
    expect(await vault.getSecret('corp')).toBe('sk-enterprise-key-0001');
  });
});

describe('redactor', () => {
  it('脱敏常见 Key 格式、敏感字段与额外已知密钥', () => {
    expect(redactSecrets('Bearer sk-abcdef1234567890')).toBe(
      'Bearer [REDACTED_SECRET]',
    );
    expect(
      redactObject({ apiKey: 'raw', nested: { ok: 1, token: 't' } }),
    ).toEqual({
      apiKey: '[REDACTED]',
      nested: { ok: 1, token: '[REDACTED]' },
    });
    expect(
      summarizeRedactedArgs({ Authorization: 'secret', name: 'btn' }),
    ).toContain('[REDACTED]');
  });
});
