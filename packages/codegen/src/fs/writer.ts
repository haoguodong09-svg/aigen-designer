import type { VirtualFile } from '@aigen-designer/types';

import { getFullVirtualFilePath } from '../core/virtualFs';
import { downloadSingleFile, downloadZipFiles } from './zip';

export interface FileSystemWritableLike {
  close: () => Promise<void>;
  write: (data: string) => Promise<void>;
}

export interface FileSystemFileHandleLike {
  createWritable: () => Promise<FileSystemWritableLike>;
}

export interface FileSystemDirectoryHandleLike {
  getDirectoryHandle: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<FileSystemDirectoryHandleLike>;
  getFileHandle: (
    name: string,
    options?: { create?: boolean },
  ) => Promise<FileSystemFileHandleLike>;
  name?: string;
}

export interface WriteFilesResult {
  cancelled?: boolean;
  directoryName?: string;
  method: 'directory' | 'single-file' | 'zip';
  writtenFiles: string[];
}

/**
 * 检测当前浏览器环境是否允许使用 File System Access API 写本地目录
 * （与 TinyEngine 一致：要求顶层窗口 + 存在 showDirectoryPicker）
 */
export function supportsFileSystemAccess(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      typeof (window as unknown as { showDirectoryPicker?: unknown })
        .showDirectoryPicker === 'function' && window.self === window.top
    );
  } catch {
    return false;
  }
}

async function ensureSubDirectory(
  root: FileSystemDirectoryHandleLike,
  dirPath: string,
): Promise<FileSystemDirectoryHandleLike> {
  const segments = dirPath.split('/').filter(Boolean);
  let current = root;
  for (const seg of segments) {
    current = await current.getDirectoryHandle(seg, { create: true });
  }
  return current;
}

/**
 * 将虚拟文件列表写入用户选择的本地目录
 */
export async function writeFilesToDirectory(
  files: VirtualFile[],
  providedHandle?: FileSystemDirectoryHandleLike,
): Promise<WriteFilesResult> {
  let rootHandle = providedHandle;

  if (!rootHandle) {
    if (!supportsFileSystemAccess()) {
      throw new Error(
        '当前浏览器环境不支持本地目录写入（File System Access API）',
      );
    }
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker: (opts?: {
            mode?: 'read' | 'readwrite';
          }) => Promise<FileSystemDirectoryHandleLike>;
        }
      ).showDirectoryPicker;
      rootHandle = await picker({ mode: 'readwrite' });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return { cancelled: true, method: 'directory', writtenFiles: [] };
      }
      throw error;
    }
  }

  const writtenFiles: string[] = [];
  for (const file of files) {
    const fullPath = getFullVirtualFilePath(file);
    if (!fullPath) continue;
    const lastSlash = fullPath.lastIndexOf('/');
    const safeDir = lastSlash === -1 ? '' : fullPath.slice(0, lastSlash);
    const safeFileName =
      lastSlash === -1 ? fullPath : fullPath.slice(lastSlash + 1);
    if (!safeFileName) continue;
    const dirHandle = safeDir
      ? await ensureSubDirectory(rootHandle, safeDir)
      : rootHandle;
    const fileHandle = await dirHandle.getFileHandle(safeFileName, {
      create: true,
    });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(file.fileContent);
    } finally {
      await writable.close();
    }
    writtenFiles.push(fullPath);
  }

  return {
    directoryName: rootHandle.name,
    method: 'directory',
    writtenFiles,
  };
}

/**
 * 统一导出入口：
 * - `strategy: 'directory'`：优先使用 File System Access API 写入本地目录，不支持时自动降级 ZIP 下载
 * - `strategy: 'zip'`：强制打包 ZIP 下载
 * - `strategy: 'single'`：直接下载单个文件（适用于单页 SFC）
 */
export async function exportVirtualFiles(
  files: VirtualFile[],
  options: {
    directoryHandle?: FileSystemDirectoryHandleLike;
    fileName?: string;
    strategy?: 'directory' | 'single' | 'zip';
  } = {},
): Promise<WriteFilesResult> {
  const strategy = options.strategy ?? 'directory';

  if (strategy === 'single' && files.length === 1) {
    downloadSingleFile(files[0]);
    return {
      method: 'single-file',
      writtenFiles: [getFullVirtualFilePath(files[0])],
    };
  }

  if (
    strategy === 'directory' &&
    (options.directoryHandle || supportsFileSystemAccess())
  ) {
    return await writeFilesToDirectory(files, options.directoryHandle);
  }

  downloadZipFiles(files, options.fileName ?? 'aigen-generated-app.zip');
  return {
    method: 'zip',
    writtenFiles: files
      .map(getFullVirtualFilePath)
      .filter((p) => Boolean(p) && !p.endsWith('/')),
  };
}
