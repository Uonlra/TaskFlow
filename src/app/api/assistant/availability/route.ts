import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { getModelConfig, isAssistantAllowed } from "@/features/assistant/server/model-service";
import { assistantAccountHeader } from "@/features/assistant/draft-contract";

export async function GET(request: Request) {
  const auth = await getCurrentAuthEnvelope();
  const expectedAccount = request.headers.get(assistantAccountHeader);
  const enabled = Boolean(
    auth?.user &&
    (expectedAccount === null || expectedAccount === auth.user.id) &&
    isAssistantAllowed(auth.user.id) &&
    getModelConfig(),
  );
  return Response.json(
    { enabled, ...(enabled && expectedAccount && { accountId: expectedAccount }) },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
