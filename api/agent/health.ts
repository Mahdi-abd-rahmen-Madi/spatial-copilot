import { getServerProxyHealth } from '../../server/agentProxy';

export async function GET(): Promise<Response> {
  return Response.json(getServerProxyHealth(process.env));
}
