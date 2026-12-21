/**
 * 截断过大的工具输出（保留头尾 + 截断摘要），防止单次工具调用撑爆上下文窗口
 */
export function truncateToolOutput(
  text: string,
  maxChars = 12_000,
): { text: string; truncated: boolean } {
  if (!text || text.length <= maxChars) {
    return { text, truncated: false };
  }
  const headSize = Math.floor(maxChars * 0.65);
  const tailSize = Math.floor(maxChars * 0.25);
  const omitted = text.length - headSize - tailSize;
  const result = `${text.slice(0, headSize)}\n\n... [输出已截断，省略 ${omitted} 字符；如需查看局部细节请缩小查询范围或指定节点 ID] ...\n\n${text.slice(text.length - tailSize)}`;
  return { text: result, truncated: true };
}
