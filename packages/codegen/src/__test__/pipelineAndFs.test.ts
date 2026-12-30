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
});
