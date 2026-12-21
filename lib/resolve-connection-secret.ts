import { resolveConfigSecret } from "@/lib/credentials";
import { platformSecret } from "@/lib/platform-connections";

/**
 * Single resolution path for integration secrets. A platform connection is
 * used ONLY when the node explicitly asks for it and the caller owns the
 * designated demo workspace; otherwise the existing encrypted vault wins.
 */
export async function resolveConnectionSecret(input: {
  provider: string;
  userId: string;
  config: Record<string, unknown>;
  field: string;
  workflowId?: string;
}): Promise<string> {
  const { provider, userId, config, field, workflowId } = input;
  if (String(config.connectionSource ?? "") === "platform") {
    const platformValue = platformSecret(provider, userId, field);
    if (!platformValue) {
      throw new Error(`${provider}: platform connection is not configured for this demo workspace.`);
    }
    return platformValue;
  }
  return resolveConfigSecret(userId, config, field, workflowId);
}
