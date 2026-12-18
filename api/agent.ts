import {
  AgentProxyError,
  getServerProxyHealth,
  handleAgentProxyRequest,
  parseAgentProxyJsonBody,
  readBoundedRequestText,
} from '../server/agentProxy';

export async function GET(): Promise<Response> {
  return Response.json(getServerProxyHealth(process.env));
}

export async function POST(request: Request): Promise<Response> {
  try {
    const rawBody = await readBoundedRequestText(request);
    const body = parseAgentProxyJsonBody(rawBody);
    const result = await handleAgentProxyRequest(body, process.env);
    return Response.json(result);
  } catch (err) {
    if (err instanceof AgentProxyError) {
      return Response.json(
        { error: err.message, code: err.code },
        { status: err.statusCode }
      );
    }
    return Response.json(
      {
        error: err instanceof Error ? err.message : 'Agent proxy request failed',
        code: 'INTERNAL_ERROR',
      },
      { status: 500 }
    );
  }
}
