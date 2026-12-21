import { cacheLife, cacheTag } from "next/cache";
import { listCredentials } from "@/lib/credentials";

/**
 * Cached wrapper for the credential metadata list. The vault module stays
 * cache-free (tests import it directly); only the listing read goes through
 * the cache, keyed per user and tagged for updateTag invalidation.
 */
export async function listCredentialsCached(userId: string, workflowId?: string) {
    "use cache";
    cacheTag(`credentials:${userId}`);
    cacheLife("dashboard");
    return listCredentials(userId, workflowId);
}
