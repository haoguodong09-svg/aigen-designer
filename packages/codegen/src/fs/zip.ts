/* eslint-disable unicorn/number-literal-case */
import type { VirtualFile } from '@aigen-designer/types';

import {
  getFullVirtualFilePath,
  normalizeVirtualPath,
} from '../core/virtualFs';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = (c & 1) === 0 ? c >>> 1 : 0xed_b8_83_20 ^ (c >>> 1);
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xff_ff_ff_ff;
  for (const byte of bytes) {
    crc = CRC32_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

function getDosTimestamp(date = new Date()): {
  dosDate: number;
  dosTime: number;
} {
  const year = Math.max(1980, date.getFullYear()) - 1980;
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosDate = ((year & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  const dosTime =
    ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  return { dosDate, dosTime };
}

/**
 * 零外部依赖标准 ZIP 归档构造器（STORE 无压缩模式 + CRC-32 + UTF-8 Flag Bit 11）。
 * 兼容 Windows 资源管理器、macOS Finder、unzip 与标准 ZIP 解析器。
 */
export function buildZipUint8Array(
  files: VirtualFile[],
  now = new Date(),
): Uint8Array {
  const encoder = new TextEncoder();
  const { dosDate, dosTime } = getDosTimestamp(now);

  interface EntryRecord {
    crc: number;
    dataBytes: Uint8Array;
    localHeader: Uint8Array;
    nameBytes: Uint8Array;
    offset: number;
  }

  const entries: EntryRecord[] = [];
  let offset = 0;

  for (const file of files) {
    const fullPath = getFullVirtualFilePath(file);
    if (!fullPath || fullPath.endsWith('/')) continue;
    const nameBytes = encoder.encode(fullPath);
    const dataBytes = encoder.encode(file.fileContent ?? '');
    const crc = computeCrc32(dataBytes);

    // Local File Header (30 bytes + fileName)
    const localHeader = new Uint8Array(30 + nameBytes.length);
    const view = new DataView(localHeader.buffer);
    view.setUint32(0, 0x04_03_4b_50, true); // Local file header signature
    view.setUint16(4, 20, true); // Version needed to extract (2.0)
    view.setUint16(6, 0x08_00, true); // General purpose bit flag: UTF-8 (bit 11)
    view.setUint16(8, 0, true); // Compression method: 0 = STORE
    view.setUint16(10, dosTime, true);
    view.setUint16(12, dosDate, true);
    view.setUint32(14, crc, true);
    view.setUint32(18, dataBytes.length, true); // Compressed size
    view.setUint32(22, dataBytes.length, true); // Uncompressed size
    view.setUint16(26, nameBytes.length, true); // File name length
    view.setUint16(28, 0, true); // Extra field length
    localHeader.set(nameBytes, 30);

    entries.push({ crc, dataBytes, localHeader, nameBytes, offset });
    offset += localHeader.length + dataBytes.length;
  }

  // Central Directory Headers
  const centralHeaders: Uint8Array[] = [];
  let centralSize = 0;

  for (const entry of entries) {
    const cd = new Uint8Array(46 + entry.nameBytes.length);
    const view = new DataView(cd.buffer);
    view.setUint32(0, 0x02_01_4b_50, true); // Central file header signature
    view.setUint16(4, 20, true); // Version made by
    view.setUint16(6, 20, true); // Version needed to extract
    view.setUint16(8, 0x08_00, true); // UTF-8 flag
    view.setUint16(10, 0, true); // Compression: STORE
    view.setUint16(12, dosTime, true);
    view.setUint16(14, dosDate, true);
    view.setUint32(16, entry.crc, true);
    view.setUint32(20, entry.dataBytes.length, true);
    view.setUint32(24, entry.dataBytes.length, true);
    view.setUint16(28, entry.nameBytes.length, true);
    view.setUint16(30, 0, true); // Extra field length
    view.setUint16(32, 0, true); // File comment length
    view.setUint16(34, 0, true); // Disk number start
    view.setUint16(36, 0, true); // Internal file attributes
    view.setUint32(38, 0, true); // External file attributes
    view.setUint32(42, entry.offset, true); // Relative offset of local header
    cd.set(entry.nameBytes, 46);

    centralHeaders.push(cd);
    centralSize += cd.length;
  }

  // End of Central Directory Record (22 bytes)
  const eocd = new Uint8Array(22);
  const eocdView = new DataView(eocd.buffer);
  eocdView.setUint32(0, 0x06_05_4b_50, true); // EOCD signature
  eocdView.setUint16(4, 0, true); // Disk number
  eocdView.setUint16(6, 0, true); // Disk where central directory starts
  eocdView.setUint16(8, entries.length, true); // Entries on this disk
  eocdView.setUint16(10, entries.length, true); // Total entries
  eocdView.setUint32(12, centralSize, true); // Size of central directory
  eocdView.setUint32(16, offset, true); // Offset of start of central directory
  eocdView.setUint16(20, 0, true); // ZIP file comment length

  const totalLength = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalLength);
  let cursor = 0;

  for (const entry of entries) {
    output.set(entry.localHeader, cursor);
    cursor += entry.localHeader.length;
    output.set(entry.dataBytes, cursor);
    cursor += entry.dataBytes.length;
  }
  for (const cd of centralHeaders) {
    output.set(cd, cursor);
    cursor += cd.length;
  }
  output.set(eocd, cursor);

  return output;
}

export function createZipBlob(files: VirtualFile[]): Blob {
  const bytes = buildZipUint8Array(files);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
}

/**
 * 浏览器端触发 ZIP 文件下载，并在触发后释放 Blob ObjectURL（修复 TinyEngine 未 revokeObjectURL 的泄漏）
 */
export function downloadZipFiles(
  files: VirtualFile[],
  zipFileName = 'aigen-generated-app.zip',
): void {
  const normalizedZip = normalizeVirtualPath(zipFileName);
  const baseZipName =
    normalizedZip.split('/').pop() || 'aigen-generated-app.zip';
  const safeName = baseZipName.toLowerCase().endsWith('.zip')
    ? baseZipName
    : `${baseZipName}.zip`;
  const blob = createZipBlob(files);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  anchor.style.display = 'none';
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  }
}

/**
 * 浏览器端单文件直接下载（单页 SFC 导出用）
 */
export function downloadSingleFile(file: VirtualFile): void {
  const normalizedFull = getFullVirtualFilePath(file);
  const safeDownloadName =
    normalizedFull.split('/').pop() || 'GeneratedPage.vue';
  const blob = new Blob([file.fileContent], {
    type: 'text/plain;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeDownloadName;
  anchor.style.display = 'none';
  document.body.append(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1000);
  }
}
