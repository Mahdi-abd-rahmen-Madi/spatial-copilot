import {
  getServerProxyHealth,
  handleAgentProxyRequest,
  type AgentProxyRequestBody,
} from '../server/agentProxy';

export async function GET(): Promise<Response> {
  return Response.json(getServerProxyHealth(process.env));
}

export async function POST(request: Request): Promise<Response> {
  try {
    const body = (await request.json()) as AgentProxyRequestBody;
    const result = await handleAgentProxyRequest(body, process.env);
    return Response.json(result);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : 'Agent proxy request failed' },
      { status: 500 }
    );
  }
}
