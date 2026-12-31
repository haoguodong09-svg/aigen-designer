/* eslint-disable unicorn/number-literal-case */
import type {
  CodegenPlugin,
  PageSchema,
  VirtualFile,
} from '@aigen-designer/types';

import type { FileSystemDirectoryHandleLike } from '../fs/writer';

import { describe, expect, it, vi } from 'vitest';

import { CodeGenerator, detectTargetUi } from '../core/codeGenerator';
import {
  buildVirtualFileTree,
  createVirtualFile,
  normalizeVirtualPath,
  VirtualFileSystem,
} from '../core/virtualFs';
import { exportVirtualFiles, writeFilesToDirectory } from '../fs/writer';
import {
  buildZipUint8Array,
  computeCrc32,
  downloadSingleFile,
  downloadZipFiles,
} from '../fs/zip';
import { generateProject } from '../generate';

/**
 * 简易标准 ZIP 解析器（仅用于单测验证生成的二进制 ZIP 字节流完全合规）
 */
function parseStoreZip(bytes: Uint8Array): Map<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder();
  const result = new Map<string, string>();
  let offset = 0;

  while (offset + 4 <= bytes.length) {
    const sig = view.getUint32(offset, true);
    switch (sig) {
      case 0x02_01_4b_50: {
        // Central Directory Header
        const nameLen = view.getUint16(offset + 28, true);
        const extraLen = view.getUint16(offset + 30, true);
        const commentLen = view.getUint16(offset + 32, true);
        offset += 46 + nameLen + extraLen + commentLen;
        break;
      }
      case 0x04_03_4b_50: {
        const flags = view.getUint16(offset + 6, true);
        expect(flags & 0x08_00).toBe(0x08_00); // UTF-8 bit 11
        const method = view.getUint16(offset + 8, true);
        expect(method).toBe(0); // STORE
        const crc = view.getUint32(offset + 14, true);
        const compSize = view.getUint32(offset + 18, true);
        const uncompSize = view.getUint32(offset + 22, true);
        expect(compSize).toBe(uncompSize);
        const nameLen = view.getUint16(offset + 26, true);
        const extraLen = view.getUint16(offset + 28, true);

        const nameStart = offset + 30;
        const name = decoder.decode(
          bytes.subarray(nameStart, nameStart + nameLen),
        );
        const dataStart = nameStart + nameLen + extraLen;
        const data = bytes.subarray(dataStart, dataStart + compSize);
        expect(computeCrc32(data)).toBe(crc);

        result.set(name, decoder.decode(data));
        offset = dataStart + compSize;
        break;
      }
      case 0x06_05_4b_50: {
        // End of Central Directory
        const totalEntries = view.getUint16(offset + 10, true);
        expect(totalEntries).toBe(result.size);
        return result;
      }
      default: {
        throw new Error(
          `Unexpected ZIP signature 0x${sig.toString(16)} at ${offset}`,
        );
      }
    }
  }
  return result;
}

describe('CodeGenerator three-stage pipeline & VirtualFS & ZIP/FS writer', () => {
  it('runs transformStart -> transform -> transformEnd (in finally) without mutating plugin array', async () => {
    const trace: string[] = [];
    const plugins: CodegenPlugin[] = [
      {
        name: 'p1',
        transform: (ctx) => {
          trace.push('p1:transform');
          ctx.addFile(createVirtualFile('a.txt', 'hello'));
        },
        transformEnd: () => {
          trace.push('p1:end');
        },
        transformStart: () => {
          trace.push('p1:start');
        },
      },
      {
        name: 'p2-throws',
        transform: () => {
          trace.push('p2:transform');
          throw new Error('boom');
        },
        transformEnd: () => {
          trace.push('p2:end');
        },
      },
    ];
    const snapshot = [...plugins];

    // tolerateError = true: 收集错误并继续执行 transformEnd
    const gen = new CodeGenerator(plugins);
    const res = await gen.generate({ schemas: [] }, { tolerateError: true });
    expect(plugins).toEqual(snapshot);
    expect(trace).toEqual([
      'p1:start',
      'p1:transform',
      'p2:transform',
      'p1:end',
      'p2:end',
    ]);
    expect(
      res.diagnostics.some(
        (d) => d.level === 'error' && d.message.includes('boom'),
      ),
    ).toBe(true);
    expect(res.files).toHaveLength(1);

    // tolerateError = false: 抛出异常，但 finally 中的 transformEnd 仍必须执行
    const trace2: string[] = [];
    const genStrict = new CodeGenerator([
      {
        name: 'strict-fail',
        transform: () => {
          trace2.push('transform');
          throw new Error('fatal');
        },
        transformEnd: () => {
          trace2.push('end');
        },
      },
    ]);
    await expect(
      genStrict.generate({ schemas: [] }, { tolerateError: false }),
    ).rejects.toThrow('fatal');
    expect(trace2).toEqual(['transform', 'end']);
  });

  it('normalizes paths, deduplicates files, and builds sorted VirtualFileTree', () => {
    const vfs = new VirtualFileSystem();
    vfs.add(
      createVirtualFile(String.raw`/src\views//Home.vue`, '<template />'),
    );
    vfs.add(
      createVirtualFile('src/views/Home.vue', '<template><div /></template>'),
    );
    vfs.add(createVirtualFile('package.json', '{}'));
    vfs.add(createVirtualFile('src/main.ts', 'console.log(1)'));

    const list = vfs.list();
    expect(list).toHaveLength(3);
    expect(vfs.get('src/views/Home.vue')?.fileContent).toBe(
      '<template><div /></template>',
    );

    const tree = buildVirtualFileTree(list);
    expect(tree[0].isDir).toBe(true);
    expect(tree[0].name).toBe('src');
    expect(tree[1].isDir).toBe(false);
    expect(tree[1].name).toBe('package.json');
  });

  it('builds standards-compliant ZIP bytes with UTF-8 filenames and valid CRC-32', () => {
    const files: VirtualFile[] = [
      createVirtualFile('package.json', '{"name":"demo"}'),
      createVirtualFile(
        'src/views/首页.vue',
        '<template><div>你好世界</div></template>',
      ),
      createVirtualFile(
        'src/composables/usePageContext.ts',
        'export const x = 1;\n',
      ),
    ];
    const zipBytes = buildZipUint8Array(files);
    const parsed = parseStoreZip(zipBytes);

    expect(parsed.size).toBe(3);
    expect(parsed.get('package.json')).toBe('{"name":"demo"}');
    expect(parsed.get('src/views/首页.vue')).toBe(
      '<template><div>你好世界</div></template>',
    );
    expect(parsed.get('src/composables/usePageContext.ts')).toBe(
      'export const x = 1;\n',
    );
  });

  it('writes nested virtual files via File System Access mock and falls back to ZIP cleanly', async () => {
    const written = new Map<string, string>();
    const makeDir = (prefix: string): FileSystemDirectoryHandleLike => ({
      getDirectoryHandle: async (name: string) =>
        makeDir(prefix ? `${prefix}/${name}` : name),
      getFileHandle: async (name: string) => {
        const key = prefix ? `${prefix}/${name}` : name;
        return {
          createWritable: async () => ({
            close: async () => {},
            write: async (data: string) => {
              written.set(key, data);
            },
          }),
        };
      },
      name: prefix || 'root-project',
    });

    const files = [
      createVirtualFile('package.json', '{}'),
      createVirtualFile('src/views/Demo.vue', '<template><div /></template>'),
    ];

    const res = await writeFilesToDirectory(files, makeDir(''));
    expect(res.method).toBe('directory');
    expect(res.directoryName).toBe('root-project');
    expect(res.writtenFiles).toEqual(['package.json', 'src/views/Demo.vue']);
    expect(written.get('src/views/Demo.vue')).toBe(
      '<template><div /></template>',
    );

    // 浏览器不支持 showDirectoryPicker 时自动降级为 ZIP 下载并调用 revokeObjectURL
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const createUrlSpy = vi.fn().mockReturnValue('blob:mock-zip');
    const revokeUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createUrlSpy,
      writable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeUrlSpy,
      writable: true,
    });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => {});

    vi.useFakeTimers();
    const fallbackRes = await exportVirtualFiles(files, {
      fileName: 'demo.zip',
      strategy: 'directory',
    });
    expect(fallbackRes.method).toBe('zip');
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1100);
    expect(revokeUrlSpy).toHaveBeenCalledWith('blob:mock-zip');
    vi.useRealTimers();

    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: origCreate,
      writable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: origRevoke,
      writable: true,
    });
    clickSpy.mockRestore();
  });

  it('formats project output with Prettier v3 standalone async API', async () => {
    const schema: PageSchema = {
      schemas: [
        {
          id: 'root',
          type: 'page',
          children: [
            {
              id: 'btn1',
              type: 'button',
              label: '提交',
              props: { type: 'primary' },
            },
          ],
        },
      ],
    };
    const formatted = await generateProject(schema, {
      format: true,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    expect(formatted.meta.formatted).toBe(true);
    expect(
      formatted.diagnostics.filter((d) => d.level === 'error'),
    ).toHaveLength(0);

    const unformatted = await generateProject(schema, {
      format: false,
      lang: 'ts',
      targetUi: 'element-plus',
    });
    expect(unformatted.meta.formatted).toBe(false);
  });

  it('auto-detects UI framework from pluginManager', () => {
    expect(detectTargetUi({ global: { uiLibrary: 'antd' } })).toBe('antd');
    expect(detectTargetUi({ global: { uiLibrary: 'element-plus' } })).toBe(
      'element-plus',
    );
    expect(
      detectTargetUi({
        component: { getConfigByType: () => ({ bindModel: 'value' }) },
      }),
    ).toBe('antd');
    expect(detectTargetUi(undefined)).toBe('element-plus');
  });

  it('handles diverse prettier standalone and plugin module interop shapes', async () => {
    type MockModule = Record<string, unknown>;
    const cases: Array<{
      expectFormatted: boolean;
      makeMocks: (formatSpy: ReturnType<typeof vi.fn>) => {
        babel: MockModule;
        estree: MockModule;
        html: MockModule;
        postcss: MockModule;
        standalone: MockModule;
        typescript: MockModule;
      };
      name: string;
    }> = [
      {
        expectFormatted: true,
        makeMocks: (formatSpy) => ({
          babel: { default: undefined, parsers: { babel: {} } },
          estree: { default: null, printers: { estree: {} } },
          html: { parsers: { vue: {} } },
          postcss: { default: { parsers: { css: {} } } },
          standalone: { default: undefined, format: formatSpy },
          typescript: { default: null, parsers: { typescript: {} } },
        }),
        name: 'default undefined/null and missing default',
      },
      {
        expectFormatted: true,
        makeMocks: (formatSpy) => ({
          babel: { default: {}, parsers: { babel: {} } },
          estree: { default: {}, printers: { estree: {} } },
          html: { default: 'invalid', parsers: { vue: {} } },
          postcss: { default: {}, languages: [] },
          standalone: { default: {}, format: formatSpy },
          typescript: { default: false, parsers: { typescript: {} } },
        }),
        name: 'non-nullish invalid default with valid named exports',
      },
      {
        expectFormatted: false,
        makeMocks: () => ({
          babel: { parsers: {} },
          estree: { printers: {} },
          html: { parsers: {} },
          postcss: { parsers: {} },
          standalone: { default: { format: 'not-a-function' } },
          typescript: { parsers: {} },
        }),
        name: 'non-function format degrades gracefully',
      },
    ];

    for (const tc of cases) {
      vi.resetModules();
      const formatSpy = vi.fn(
        async (code: string, _options: { plugins: unknown[] }) =>
          `/*formatted*/\n${code}`,
      );
      const mocks = tc.makeMocks(formatSpy);

      vi.doMock('prettier/standalone', () => mocks.standalone);
      vi.doMock('prettier/plugins/babel', () => mocks.babel);
      vi.doMock('prettier/plugins/estree', () => mocks.estree);
      vi.doMock('prettier/plugins/html', () => mocks.html);
      vi.doMock('prettier/plugins/postcss', () => mocks.postcss);
      vi.doMock('prettier/plugins/typescript', () => mocks.typescript);

      try {
        const { CodeGenerator: IsolatedCodeGenerator } = await import(
          '../core/codeGenerator'
        );
        const { createFormatCodePlugin: createIsolatedFormatPlugin } =
          await import('../plugins/formatCodePlugin');

        const gen = new IsolatedCodeGenerator([
          {
            name: 'seed',
            transform: (ctx) => {
              ctx.addFile(createVirtualFile('src/demo.ts', 'const a=1'));
            },
          },
          createIsolatedFormatPlugin(),
        ]);

        const res = await gen.generate({ schemas: [] }, { format: true });
        expect(res.meta.formatted, tc.name).toBe(tc.expectFormatted);

        if (tc.expectFormatted) {
          expect(formatSpy, tc.name).toHaveBeenCalledTimes(1);
          const [, opts] = formatSpy.mock.calls[0];
          expect(opts.plugins, tc.name).toHaveLength(5);
          for (const plugin of opts.plugins) {
            expect(plugin, tc.name).toEqual(expect.any(Object));
            const keys = Object.keys(plugin as Record<string, unknown>);
            expect(
              keys.some((k) =>
                ['languages', 'parsers', 'printers'].includes(k),
              ),
              tc.name,
            ).toBe(true);
          }
          expect(res.files[0].fileContent, tc.name).toBe(
            '/*formatted*/\nconst a=1',
          );
        } else {
          expect(
            res.diagnostics.some((d) => d.code === 'PRETTIER_UNAVAILABLE'),
            tc.name,
          ).toBe(true);
          expect(res.files[0].fileContent, tc.name).toBe('const a=1');
        }
      } finally {
        vi.doUnmock('prettier/standalone');
        vi.doUnmock('prettier/plugins/babel');
        vi.doUnmock('prettier/plugins/estree');
        vi.doUnmock('prettier/plugins/html');
        vi.doUnmock('prettier/plugins/postcss');
        vi.doUnmock('prettier/plugins/typescript');
        vi.resetModules();
      }
    }
  });
  it('blocks path traversal, Windows drive paths, null bytes, and undefined in virtualFs, writer, and zip (P1-02)', async () => {
    expect(normalizeVirtualPath(undefined as unknown as string)).toBe('');
    expect(normalizeVirtualPath(null as unknown as string)).toBe('');
    expect(normalizeVirtualPath(String.raw`C:\Windows\evil.ts`)).toBe(
      'Windows/evil.ts',
    );
    expect(normalizeVirtualPath(String.raw`\\?\C:\Windows\evil.ts`)).toBe(
      'Windows/evil.ts',
    );
    expect(normalizeVirtualPath('C:relative.ts')).toBe('relative.ts');
    expect(normalizeVirtualPath('../../etc/passwd')).toBe('etc/passwd');
    expect(normalizeVirtualPath('src/../pkg/index.ts')).toBe('pkg/index.ts');
    expect(normalizeVirtualPath('../..')).toBe('');
    expect(normalizeVirtualPath('src/\0evil.ts')).toBe('src/evil.ts');
    expect(normalizeVirtualPath('src/D:/nested.ts')).toBe('src/nested.ts');
    expect(normalizeVirtualPath('a/b/D:C:evil.ts')).toBe('a/b/evil.ts');

    const vfs = new VirtualFileSystem();
    vfs.add({
      fileContent: 'nope',
      fileName: '..',
      path: '..',
    });
    expect(vfs.list()).toHaveLength(0);
    vfs.add({
      fileContent: 'safe',
      fileName: '../../evil.ts',
      path: String.raw`C:\outside\..\sub`,
    });
    expect(vfs.list().map((f) => `${f.path}/${f.fileName}`)).toEqual([
      'sub/evil.ts',
    ]);

    const maliciousFiles: VirtualFile[] = [
      {
        fileContent: 'x',
        fileName: '../evil.ts',
        path: '../../etc',
      },
      {
        fileContent: 'y',
        fileName: 'win.ts',
        path: String.raw`C:\Windows\System32`,
      },
      {
        fileContent: 'ignored',
        fileName: '..',
        path: '../..',
      },
      {
        fileContent: 'dir-only',
        fileName: '',
        path: 'src',
      },
    ];

    const writtenPaths: string[] = [];
    const makeDir = (prefix: string): FileSystemDirectoryHandleLike => ({
      getDirectoryHandle: async (name: string) => {
        expect(name).not.toBe('..');
        expect(name).not.toMatch(/^[a-z]:/i);
        return makeDir(prefix ? `${prefix}/${name}` : name);
      },
      getFileHandle: async (name: string) => {
        expect(name).not.toContain('/');
        expect(name).not.toBe('..');
        const key = prefix ? `${prefix}/${name}` : name;
        return {
          createWritable: async () => ({
            close: async () => {},
            write: async () => {
              writtenPaths.push(key);
            },
          }),
        };
      },
      name: 'sandbox',
    });

    const writeRes = await writeFilesToDirectory(maliciousFiles, makeDir(''));
    expect(writeRes.writtenFiles).toEqual([
      'etc/evil.ts',
      'Windows/System32/win.ts',
    ]);
    expect(writtenPaths).toEqual(['etc/evil.ts', 'Windows/System32/win.ts']);

    const zipEntries = parseStoreZip(buildZipUint8Array(maliciousFiles));
    expect([...zipEntries.keys()]).toEqual([
      'etc/evil.ts',
      'Windows/System32/win.ts',
    ]);
    const tree = buildVirtualFileTree(maliciousFiles);
    expect(tree.map((n) => n.name)).toEqual(['etc', 'Windows']);

    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn().mockReturnValue('blob:mock'),
      writable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
      writable: true,
    });
    const downloads: string[] = [];
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        downloads.push(this.download);
      });
    vi.useFakeTimers();
    try {
      downloadZipFiles(maliciousFiles, String.raw`..\..\C:\evil-archive`);
      downloadZipFiles(maliciousFiles, 'UPPER.ZIP');
      const zipExport = await exportVirtualFiles(maliciousFiles, {
        fileName: 'UPPER.ZIP',
        strategy: 'zip',
      });
      expect(zipExport.writtenFiles).toEqual([
        'etc/evil.ts',
        'Windows/System32/win.ts',
      ]);
      downloadSingleFile({
        fileContent: 'ok',
        fileName: '../../secret.vue',
        path: String.raw`C:\tmp`,
      });
      expect(downloads).toEqual([
        'evil-archive.zip',
        'UPPER.ZIP',
        'UPPER.ZIP',
        'secret.vue',
      ]);
      vi.advanceTimersByTime(1100);
    } finally {
      vi.useRealTimers();
      clickSpy.mockRestore();
      Object.defineProperty(URL, 'createObjectURL', {
        configurable: true,
        value: origCreate,
        writable: true,
      });
      Object.defineProperty(URL, 'revokeObjectURL', {
        configurable: true,
        value: origRevoke,
        writable: true,
      });
    }
  });

  it('caches formatted files via LRU in formatCodePlugin to skip redundant Prettier runs', async () => {
    vi.resetModules();
    const formatSpy = vi.fn(
      async (code: string) => `/*cached-fmt*/\n${code.trim()}\n`,
    );
    vi.doMock('prettier/standalone', () => ({ format: formatSpy }));
    vi.doMock('prettier/plugins/babel', () => ({ parsers: { babel: {} } }));
    vi.doMock('prettier/plugins/estree', () => ({ printers: { estree: {} } }));
    vi.doMock('prettier/plugins/html', () => ({ parsers: { vue: {} } }));
    vi.doMock('prettier/plugins/postcss', () => ({ parsers: { css: {} } }));
    vi.doMock('prettier/plugins/typescript', () => ({
      parsers: { typescript: {} },
    }));

    try {
      const { CodeGenerator: IsolatedCodeGenerator } = await import(
        '../core/codeGenerator'
      );
      const { clearFormatCodeCache, createFormatCodePlugin } = await import(
        '../plugins/formatCodePlugin'
      );
      clearFormatCodeCache();

      let dynamicContent = 'const a = 1';
      const gen = new IsolatedCodeGenerator([
        {
          name: 'seed-files',
          transform: (ctx) => {
            ctx.addFile(createVirtualFile('src/static.ts', 'export const k=1'));
            ctx.addFile(createVirtualFile('src/dynamic.ts', dynamicContent));
          },
        },
        createFormatCodePlugin(),
      ]);

      // 首次生成：两个文件均未命中缓存
      const r1 = await gen.generate({ schemas: [] }, { format: true });
      expect(r1.meta.formatted).toBe(true);
      expect(formatSpy).toHaveBeenCalledTimes(2);

      // 再次生成相同内容：全部命中 LRU 缓存，Prettier 零重复调用
      const r2 = await gen.generate({ schemas: [] }, { format: true });
      expect(r2.meta.formatted).toBe(true);
      expect(formatSpy).toHaveBeenCalledTimes(2);
      expect(r2.files.map((f) => f.fileContent)).toEqual(
        r1.files.map((f) => f.fileContent),
      );

      // 仅变更 dynamic.ts：仅重新格式化变更文件
      dynamicContent = 'const a = 2';
      const r3 = await gen.generate({ schemas: [] }, { format: true });
      expect(r3.meta.formatted).toBe(true);
      expect(formatSpy).toHaveBeenCalledTimes(3);
    } finally {
      vi.doUnmock('prettier/standalone');
      vi.doUnmock('prettier/plugins/babel');
      vi.doUnmock('prettier/plugins/estree');
      vi.doUnmock('prettier/plugins/html');
      vi.doUnmock('prettier/plugins/postcss');
      vi.doUnmock('prettier/plugins/typescript');
      vi.resetModules();
    }
  });

  it('formats via prettier worker protocol, isolates single-file errors, and falls back when worker fails', async () => {
    const { handlePrettierWorkerRequest } = await import(
      '../plugins/prettier.worker'
    );
    const {
      disposePrettierWorker,
      formatFilesInWorker,
      prewarmPrettierWorker,
    } = await import('../plugins/prettierWorkerBridge');
    const { clearFormatCodeCache, createFormatCodePlugin } = await import(
      '../plugins/formatCodePlugin'
    );

    // 1) Worker 纯函数协议：warmup + 批量格式化 + 单文件语法错误隔离
    const warmRes = await handlePrettierWorkerRequest({
      id: 1,
      type: 'warmup',
    });
    expect(warmRes).toEqual({ id: 1, ready: true, type: 'warmed' });

    const batchRes = await handlePrettierWorkerRequest({
      files: [
        { code: 'const x=1', key: 'src/ok.ts', parser: 'typescript' },
        { code: 'const broken = {', key: 'src/bad.ts', parser: 'typescript' },
      ],
      id: 2,
      type: 'format',
    });
    expect(batchRes.type).toBe('formatted');
    if (batchRes.type === 'formatted') {
      expect(batchRes.results[0].formatted).toBe('const x = 1;\n');
      expect(batchRes.results[1].formatted).toBeUndefined();
      expect(batchRes.results[1].error).toBeTruthy();
    }

    // 2) 桥接层：模拟 Worker 正常返回与运行期 error 自动降级至主线程
    const originalWorker = globalThis.Worker;
    let mode: 'error' | 'ok' = 'ok';
    let terminatedCount = 0;

    class MockPrettierWorker {
      private listeners = new Map<string, Array<(e: any) => void>>();
      addEventListener(type: string, cb: (e: any) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(cb);
        this.listeners.set(type, list);
      }
      postMessage(msg: any) {
        queueMicrotask(() => {
          if (mode === 'error') {
            for (const cb of this.listeners.get('error') ?? []) {
              cb({ message: 'mock worker crash' });
            }
            return;
          }
          if (msg.type === 'warmup') {
            for (const cb of this.listeners.get('message') ?? []) {
              cb({ data: { id: msg.id, ready: true, type: 'warmed' } });
            }
            return;
          }
          if (msg.type === 'format') {
            const results = msg.files.map((f: any) => ({
              formatted: `/*worker*/ ${f.code.trim()}\n`,
              key: f.key,
            }));
            for (const cb of this.listeners.get('message') ?? []) {
              cb({ data: { id: msg.id, results, type: 'formatted' } });
            }
          }
        });
      }
      terminate() {
        terminatedCount++;
      }
    }

    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      value: MockPrettierWorker,
      writable: true,
    });

    try {
      disposePrettierWorker();
      prewarmPrettierWorker();
      const workerOk = await formatFilesInWorker([
        { code: 'const a=1', key: 'src/a.ts', parser: 'typescript' },
      ]);
      expect(workerOk).toEqual([
        { formatted: '/*worker*/ const a=1\n', key: 'src/a.ts' },
      ]);

      // 模拟 Worker 运行期崩溃：formatFilesInWorker 应返回 null 且不悬挂
      mode = 'error';
      const workerFailed = await formatFilesInWorker([
        { code: 'const b=2', key: 'src/b.ts', parser: 'typescript' },
      ]);
      expect(workerFailed).toBeNull();
      expect(terminatedCount).toBeGreaterThanOrEqual(1);

      // 崩溃后 formatCodePlugin 应自动回退主线程 Prettier 完成格式化
      clearFormatCodeCache();
      const gen = new CodeGenerator([
        {
          name: 'seed-fallback',
          transform: (ctx) => {
            ctx.addFile(createVirtualFile('src/fallback.ts', 'const z=42'));
          },
        },
        createFormatCodePlugin(),
      ]);
      const fallbackRes = await gen.generate({ schemas: [] }, { format: true });
      expect(fallbackRes.meta.formatted).toBe(true);
      expect(fallbackRes.files[0].fileContent).toBe('const z = 42;\n');
    } finally {
      disposePrettierWorker();
      if (originalWorker === undefined) {
        delete (globalThis as Record<string, unknown>).Worker;
      } else {
        Object.defineProperty(globalThis, 'Worker', {
          configurable: true,
          value: originalWorker,
          writable: true,
        });
      }
    }
  });

  it('recovers prettier worker after timeout, handles messageerror, and correlates out-of-order concurrent requests', async () => {
    const { disposePrettierWorker, formatFilesInWorker } = await import(
      '../plugins/prettierWorkerBridge'
    );
    const originalWorker = globalThis.Worker;
    let behavior: 'hang' | 'messageerror' | 'out-of-order' = 'out-of-order';
    let createdCount = 0;
    let terminatedCount = 0;
    const queued: Array<{
      id: number;
      key: string;
      listeners: Array<(e: any) => void>;
    }> = [];

    class ControlledMockWorker {
      private listeners = new Map<string, Array<(e: any) => void>>();
      constructor() {
        createdCount++;
      }
      addEventListener(type: string, cb: (e: any) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(cb);
        this.listeners.set(type, list);
      }
      postMessage(msg: any) {
        if (behavior === 'hang') {
          return;
        }
        if (behavior === 'messageerror') {
          queueMicrotask(() => {
            for (const cb of this.listeners.get('messageerror') ?? []) {
              cb({});
            }
          });
          return;
        }
        if (msg.type === 'format') {
          queued.push({
            id: msg.id,
            key: msg.files[0].key,
            listeners: this.listeners.get('message') ?? [],
          });
          if (queued.length === 2) {
            // 故意倒序响应（先回 id=2 再回 id=1）验证按请求 id 精确关联
            const [first, second] = queued.splice(0, 2);
            queueMicrotask(() => {
              for (const cb of second.listeners) {
                cb({
                  data: {
                    id: second.id,
                    results: [
                      { formatted: `resp:${second.key}`, key: second.key },
                    ],
                    type: 'formatted',
                  },
                });
              }
              for (const cb of first.listeners) {
                cb({
                  data: {
                    id: first.id,
                    results: [
                      { formatted: `resp:${first.key}`, key: first.key },
                    ],
                    type: 'formatted',
                  },
                });
              }
            });
          }
        }
      }
      terminate() {
        terminatedCount++;
      }
    }

    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      value: ControlledMockWorker,
      writable: true,
    });

    try {
      disposePrettierWorker();

      // 1) 并发倒序响应按 id 精确匹配
      const [resA, resB] = await Promise.all([
        formatFilesInWorker([
          { code: 'const a=1', key: 'a.ts', parser: 'typescript' },
        ]),
        formatFilesInWorker([
          { code: 'const b=2', key: 'b.ts', parser: 'typescript' },
        ]),
      ]);
      expect(resA).toEqual([{ formatted: 'resp:a.ts', key: 'a.ts' }]);
      expect(resB).toEqual([{ formatted: 'resp:b.ts', key: 'b.ts' }]);
      expect(createdCount).toBe(1);

      // 2) 超时不永久锁定降级：超时回收卡住的 Worker，后续请求可重建恢复
      behavior = 'hang';
      const timedOut = await formatFilesInWorker(
        [{ code: 'const slow=1', key: 'slow.ts', parser: 'typescript' }],
        25,
      );
      expect(timedOut).toBeNull();
      expect(terminatedCount).toBe(1);

      // 3) messageerror 同样不会悬挂，且已正常响应过的 Worker 仅回收而不永久锁定
      behavior = 'messageerror';
      const msgErr = await formatFilesInWorker([
        { code: 'const m=1', key: 'm.ts', parser: 'typescript' },
      ]);
      expect(msgErr).toBeNull();
      expect(createdCount).toBe(2);
      expect(terminatedCount).toBe(2);

      // 4) 恢复正常后可重建第 3 个 Worker 实例继续工作，同时重置连续失败计数
      behavior = 'out-of-order';
      const [recA, recB] = await Promise.all([
        formatFilesInWorker([
          { code: 'const c=3', key: 'c.ts', parser: 'typescript' },
        ]),
        formatFilesInWorker([
          { code: 'const d=4', key: 'd.ts', parser: 'typescript' },
        ]),
      ]);
      expect(recA).toEqual([{ formatted: 'resp:c.ts', key: 'c.ts' }]);
      expect(recB).toEqual([{ formatted: 'resp:d.ts', key: 'd.ts' }]);
      expect(createdCount).toBe(3);

      // 5) 连续失败达到阈值（3 次）后自动锁定降级，不再无限重建失败 Worker
      behavior = 'messageerror';
      expect(
        await formatFilesInWorker([
          { code: 'const e=1', key: 'e1.ts', parser: 'typescript' },
        ]),
      ).toBeNull();
      expect(
        await formatFilesInWorker([
          { code: 'const e=2', key: 'e2.ts', parser: 'typescript' },
        ]),
      ).toBeNull();
      expect(
        await formatFilesInWorker([
          { code: 'const e=3', key: 'e3.ts', parser: 'typescript' },
        ]),
      ).toBeNull();
      const countAfterLatch = createdCount;
      expect(
        await formatFilesInWorker([
          { code: 'const e=4', key: 'e4.ts', parser: 'typescript' },
        ]),
      ).toBeNull();
      expect(createdCount).toBe(countAfterLatch);
    } finally {
      disposePrettierWorker();
      if (originalWorker === undefined) {
        delete (globalThis as Record<string, unknown>).Worker;
      } else {
        Object.defineProperty(globalThis, 'Worker', {
          configurable: true,
          value: originalWorker,
          writable: true,
        });
      }
    }
  });

  it('ignores late error/messageerror events from a superseded recycled worker instance', async () => {
    const { disposePrettierWorker, formatFilesInWorker } = await import(
      '../plugins/prettierWorkerBridge'
    );
    const originalWorker = globalThis.Worker;
    const instances: Array<{
      emit: (type: string, payload: any) => void;
      terminated: boolean;
    }> = [];

    class InspectableMockWorker {
      public terminated = false;
      private readonly idx: number;
      private listeners = new Map<string, Array<(e: any) => void>>();
      constructor() {
        this.idx = instances.length;
        instances.push({
          emit: (type, payload) => {
            for (const cb of this.listeners.get(type) ?? []) {
              cb(payload);
            }
          },
          terminated: false,
        });
      }
      addEventListener(type: string, cb: (e: any) => void) {
        const list = this.listeners.get(type) ?? [];
        list.push(cb);
        this.listeners.set(type, list);
      }
      postMessage(msg: any) {
        // 第 1 个实例故意挂起触发超时；第 2 个实例在延迟 15ms 后正常返回
        if (this.idx === 1 && msg.type === 'format') {
          setTimeout(() => {
            for (const cb of this.listeners.get('message') ?? []) {
              cb({
                data: {
                  id: msg.id,
                  results: [
                    {
                      formatted: `w2:${msg.files[0].key}`,
                      key: msg.files[0].key,
                    },
                  ],
                  type: 'formatted',
                },
              });
            }
          }, 15);
        }
      }
      terminate() {
        this.terminated = true;
        if (instances[this.idx]) {
          instances[this.idx].terminated = true;
        }
      }
    }

    Object.defineProperty(globalThis, 'Worker', {
      configurable: true,
      value: InspectableMockWorker,
      writable: true,
    });

    try {
      disposePrettierWorker();
      // 实例 1 超时被回收
      const timedOut = await formatFilesInWorker(
        [{ code: 'const a=1', key: 'a.ts', parser: 'typescript' }],
        20,
      );
      expect(timedOut).toBeNull();
      expect(instances).toHaveLength(1);

      // 启动实例 2 的格式化请求，在飞行期间故意从已回收的实例 1 派发迟到的 error/messageerror
      const pendingW2 = formatFilesInWorker([
        { code: 'const b=2', key: 'b.ts', parser: 'typescript' },
      ]);
      expect(instances).toHaveLength(2);
      instances[0].emit('error', { message: 'late stale error from worker 1' });
      instances[0].emit('messageerror', {});

      // 实例 2 不应受实例 1 迟到事件干扰，正常返回结果且未被终止
      const resW2 = await pendingW2;
      expect(resW2).toEqual([{ formatted: 'w2:b.ts', key: 'b.ts' }]);
      expect(instances[1].terminated).toBe(false);
    } finally {
      disposePrettierWorker();
      if (originalWorker === undefined) {
        delete (globalThis as Record<string, unknown>).Worker;
      } else {
        Object.defineProperty(globalThis, 'Worker', {
          configurable: true,
          value: originalWorker,
          writable: true,
        });
      }
    }
  });
});
