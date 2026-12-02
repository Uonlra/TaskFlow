import { getCurrentAuthEnvelope } from "@/shared/lib/appwrite/server";
import { getModelConfig, isAssistantAllowed } from "@/features/assistant/server/model-service";

export async function GET() {
  const auth = await getCurrentAuthEnvelope();
  const enabled = Boolean(auth?.user && isAssistantAllowed(auth.user.id) && getModelConfig());
  return Response.json({ enabled }, { headers: { "Cache-Control": "private, no-store" } });
}
