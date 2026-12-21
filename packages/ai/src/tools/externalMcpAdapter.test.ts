import { afterEach, describe, expect, it, vi } from 'vitest';

import { createHttpMcpClientAdapter } from './externalMcpAdapter';

describe('createHttpMcpClientAdapter', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('完成 initialize -> tools/list -> tools/call 并加命名空间前缀与 write 风险等级', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 1,
            jsonrpc: '2.0',
            result: { capabilities: {} },
          }),
          { headers: { 'mcp-session-id': 'sess_1' }, status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 2,
            jsonrpc: '2.0',
            result: {
              tools: [
                {
                  description: '查询用户',
                  inputSchema: {
                    properties: { id: { type: 'string' } },
                    type: 'object',
                  },
                  name: 'lookup_user',
                },
              ],
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          'data: {"id":3,"jsonrpc":"2.0","result":{"content":[{"type":"text","text":"Alice"}]}}\n\n',
          { headers: { 'content-type': 'text/event-stream' }, status: 200 },
        ),
      );

    const adapter = createHttpMcpClientAdapter();
    const tools = await adapter.connect({
      enabled: true,
      id: 'erp-srv',
      name: 'ERP',
      transport: 'streamable-http',
      url: 'https://mcp.example.com/mcp',
    });

    expect(tools).toHaveLength(1);
    expect(tools[0].name).toBe('mcp_erp-srv_lookup_user');
    expect(tools[0].riskLevel).toBe('write');

    const res = await tools[0].execute(
      { id: 'u1' },
      {
        getOverview: () => ({
          canvasMode: 'desktop',
          cssLength: 0,
          methodNames: [],
          nodeCount: 1,
          reactiveRuleCount: 0,
          selectedNode: null,
          varNames: [],
        }),
        getPageSchema: () => ({ schemas: [] }),
        getSelectedNode: () => null,
        knowledgeBase: {} as never,
        mode: 'agent',
        onUpdatePlan: () => {},
        signal: new AbortController().signal,
      },
    );
    expect(res.ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    const lastHeaders = fetchSpy.mock.calls[2][1]?.headers as Record<
      string,
      string
    >;
    expect(lastHeaders['Mcp-Session-Id']).toBe('sess_1');
  });
});
