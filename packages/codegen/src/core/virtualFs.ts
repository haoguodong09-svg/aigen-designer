import type { VirtualFile, VirtualFileLanguage } from '@aigen-designer/types';

export interface VirtualTreeNode {
  children?: VirtualTreeNode[];
  file?: VirtualFile;
  isDir: boolean;
  name: string;
  path: string;
}

export function normalizeVirtualPath(rawPath: string): string {
  if (typeof rawPath !== 'string' || !rawPath) return '';
  const cleaned = rawPath
    .replaceAll('\0', '')
    .replaceAll('\\', '/')
    .replace(/^\/+/, '')
    .replace(/^\?\/+/, '')
    .replace(/^[a-z]:\/?/i, '')
    .replace(/^\/+/, '');
  const segments: string[] = [];
  for (const seg of cleaned.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      segments.pop();
      continue;
    }
    const safeSeg = seg.replace(/^(?:[a-z]:)+/i, '');
    if (!safeSeg || safeSeg === '.' || safeSeg === '..') continue;
    segments.push(safeSeg);
  }
  return segments.join('/');
}

export function inferLanguageFromFileName(
  fileName: string,
): VirtualFileLanguage {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.vue')) return 'vue';
  if (
    lower.endsWith('.ts') ||
    lower.endsWith('.mts') ||
    lower.endsWith('.cts')
  ) {
    return 'ts';
  }
  if (
    lower.endsWith('.js') ||
    lower.endsWith('.mjs') ||
    lower.endsWith('.cjs')
  ) {
    return 'js';
  }
  if (lower.endsWith('.json') || lower.endsWith('.jsonc')) return 'json';
  if (lower.endsWith('.html')) return 'html';
  if (
    lower.endsWith('.css') ||
    lower.endsWith('.less') ||
    lower.endsWith('.scss')
  ) {
    return 'css';
  }
  if (lower.endsWith('.md')) return 'markdown';
  return 'text';
}

export function getFullVirtualFilePath(file: VirtualFile): string {
  const cleanDir = normalizeVirtualPath(file.path);
  const cleanName = normalizeVirtualPath(file.fileName);
  return cleanDir ? `${cleanDir}/${cleanName}` : cleanName;
}

export function createVirtualFile(
  fullPath: string,
  fileContent: string,
  extra?: Partial<Pick<VirtualFile, 'category' | 'language'>>,
): VirtualFile {
  const normalized = normalizeVirtualPath(fullPath);
  const lastSlash = normalized.lastIndexOf('/');
  const path = lastSlash === -1 ? '' : normalized.slice(0, lastSlash);
  const fileName =
    lastSlash === -1 ? normalized : normalized.slice(lastSlash + 1);
  return {
    category: extra?.category ?? 'other',
    fileContent,
    fileName,
    language: extra?.language ?? inferLanguageFromFileName(fileName),
    path,
  };
}

/**
 * 内存虚拟文件系统：支持路径去重覆写、稳定排序与目录树构建
 */
export class VirtualFileSystem {
  private files = new Map<string, VirtualFile>();

  public add(file: VirtualFile): void {
    const full = getFullVirtualFilePath(file);
    if (!full) return;
    const lastSlash = full.lastIndexOf('/');
    const safePath = lastSlash === -1 ? '' : full.slice(0, lastSlash);
    const safeName = lastSlash === -1 ? full : full.slice(lastSlash + 1);
    if (!safeName) return;
    this.files.set(full, {
      ...file,
      fileName: safeName,
      language: file.language ?? inferLanguageFromFileName(safeName),
      path: safePath,
    });
  }

  public get(fullPath: string): undefined | VirtualFile {
    return this.files.get(normalizeVirtualPath(fullPath));
  }

  public list(): VirtualFile[] {
    return [...this.files.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, file]) => file);
  }

  public remove(fullPath: string): void {
    this.files.delete(normalizeVirtualPath(fullPath));
  }
}

/**
 * 将扁平虚拟文件列表转换为前端展示用的嵌套目录树（目录优先、字典序）
 */
export function buildVirtualFileTree(files: VirtualFile[]): VirtualTreeNode[] {
  const rootChildren: VirtualTreeNode[] = [];
  const dirMap = new Map<string, VirtualTreeNode>();

  const ensureDir = (dirPath: string): VirtualTreeNode[] => {
    if (!dirPath) return rootChildren;
    const existing = dirMap.get(dirPath);
    if (existing?.children) return existing.children;

    const segments = dirPath.split('/');
    let currentPath = '';
    let currentList = rootChildren;

    for (const seg of segments) {
      currentPath = currentPath ? `${currentPath}/${seg}` : seg;
      let node = dirMap.get(currentPath);
      if (!node) {
        node = {
          isDir: true,
          name: seg,
          path: currentPath,
          children: [],
        };
        dirMap.set(currentPath, node);
        currentList.push(node);
      }
      if (!node.children) node.children = [];
      currentList = node.children;
    }
    return currentList;
  };

  for (const file of files) {
    const fullPath = getFullVirtualFilePath(file);
    if (!fullPath || fullPath.endsWith('/')) continue;
    const lastSlash = fullPath.lastIndexOf('/');
    const safeDir = lastSlash === -1 ? '' : fullPath.slice(0, lastSlash);
    const safeName =
      lastSlash === -1 ? fullPath : fullPath.slice(lastSlash + 1);
    if (!safeName) continue;
    const parentList = ensureDir(safeDir);
    parentList.push({
      file,
      isDir: false,
      name: safeName,
      path: fullPath,
    });
  }

  const sortTree = (nodes: VirtualTreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    for (const node of nodes) {
      if (node.children) sortTree(node.children);
    }
  };
  sortTree(rootChildren);

  return rootChildren;
}
