"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, AlertCircle, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  clearDemoWorkspaceResource,
  discoverDemoResources,
  getDemoWorkspaceSettings,
  setDemoWorkspaceResource,
  testDemoConnection,
} from "@/app/modules/settings/actions";

type View = Awaited<ReturnType<typeof getDemoWorkspaceSettings>>;
type Resource = NonNullable<View>["resources"][number];

const STATE_LABEL: Record<string, string> = {
  missing: "Missing",
  configured_unverified: "Configured but unverified",
  verified: "Verified",
  auth_failed: "Authentication failed",
  permission_denied: "Permission denied",
  invalid_resource: "Invalid resource",
  provider_unreachable: "Provider unreachable",
};

const RESOURCE_HELP: Record<string, string> = {
  githubRepo: "owner/name of a repository the token can open issues in.",
  notionDatabaseId: "The database must be shared with the Notion integration.",
  telegramChatId: "Add the bot to the chat, send it a message, then paste the chat id (e.g. from @userinfobot).",
  googleCalendarId: "If this shows Authentication failed, the refresh token is expired or belongs to another OAuth client — mint a new offline token.",
};

function StateBadge({ state }: { state: string }) {
  const good = state === "verified";
  const bad = ["auth_failed", "permission_denied", "provider_unreachable"].includes(state);
  return (
    <span className={cn(
      "inline-flex items-center gap-1 text-[11px] font-medium",
      good ? "text-emerald-600 dark:text-emerald-400" : bad ? "text-destructive" : "text-amber-700 dark:text-amber-400"
    )}>
      {good ? <CheckCircle2 className="size-3.5" aria-hidden="true" /> : <AlertCircle className="size-3.5" aria-hidden="true" />}
      {STATE_LABEL[state] ?? state}
    </span>
  );
}

export function DemoWorkspaceSettings() {
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [options, setOptions] = useState<Record<string, Array<{ id: string; label: string }>>>({});
  const [hints, setHints] = useState<Record<string, string>>({});
  const [connectionState, setConnectionState] = useState<
    Record<string, { status: "running" | "ok" | "error"; state?: string; message?: string }>
  >({});

  const load = useCallback(async () => {
    try { setView(await getDemoWorkspaceSettings()); setError(null); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not load demo workspace settings."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const testConnection = async (provider: string) => {
    setConnectionState((current) => ({ ...current, [provider]: { status: "running" } }));
    try {
      const result = await testDemoConnection(provider);
      setConnectionState((current) => ({
        ...current,
        [provider]: { status: result.ok ? "ok" : "error", state: result.state, message: result.message },
      }));
    } catch (err) {
      setConnectionState((current) => ({
        ...current,
        [provider]: { status: "error", message: err instanceof Error ? err.message : "Test failed." },
      }));
    }
  };

  const discover = async (provider: string) => {
    setBusy(`discover-${provider}`);
    try {
      const result = await discoverDemoResources(provider);
      setOptions((current) => ({ ...current, [provider]: result.options }));
      setHints((current) => ({ ...current, [provider]: result.hint ?? (result.options.length ? "" : "No resources returned.") }));
    } catch (err) {
      setHints((current) => ({ ...current, [provider]: err instanceof Error ? err.message : "Discovery failed." }));
    } finally { setBusy(null); }
  };

  const save = async (resource: Resource) => {
    const value = (inputs[resource.key] ?? "").trim();
    if (!value) return;
    setBusy(`save-${resource.key}`);
    try {
      const result = await setDemoWorkspaceResource(resource.key, value);
      if (!result.ok) setError(result.error);
      await load();
    } finally { setBusy(null); }
  };

  const clear = async (resource: Resource) => {
    setBusy(`clear-${resource.key}`);
    try { await clearDemoWorkspaceResource(resource.key); await load(); }
    finally { setBusy(null); }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground">Demo workspace</h1>
        <p className="mt-1 text-[13px] text-muted-foreground">
          Configure integrations and their default resources once. Templates inherit verified selections automatically. No secrets are stored here.
        </p>
      </div>

      {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/[0.07] px-3 py-2 text-[12px] text-destructive">{error}</p>}
      {!view && !error && <p className="text-[13px] text-muted-foreground">Loading settings…</p>}

      {view && (
        <>
          <section className="space-y-2">
            <h2 className="text-[13px] font-semibold text-foreground">Connections</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              {view.connections.map((connection) => {
                const probe = connectionState[connection.provider];
                const stateText = probe?.state ? STATE_LABEL[probe.state] ?? probe.state : connection.configured ? "Configured (unverified)" : "Not configured";
                const good = probe?.state === "verified";
                const bad = probe?.state ? ["auth_failed", "permission_denied", "invalid_resource", "provider_unreachable"].includes(probe.state) : false;
                return (
                  <div key={connection.provider} className="rounded-lg border border-border/70 bg-card px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-medium text-foreground">{connection.label}</span>
                      <span className="flex items-center gap-2">
                        <span className={cn("text-[11px]", good ? "text-emerald-600 dark:text-emerald-400" : bad ? "text-destructive" : "text-muted-foreground")}>
                          {probe?.status === "running" ? "Testing…" : stateText}
                        </span>
                        <button
                          type="button"
                          onClick={() => testConnection(connection.provider)}
                          disabled={probe?.status === "running"}
                          className="h-7 rounded-md border border-border/70 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/30 hover:text-primary disabled:opacity-60"
                        >
                          Test
                        </button>
                      </span>
                    </div>
                    {probe?.message && probe.status !== "running" && (
                      <p className={cn("mt-1 text-[11px] leading-4", bad ? "text-destructive" : "text-muted-foreground")}>{probe.message}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          <section className="space-y-3">
            <h2 className="text-[13px] font-semibold text-foreground">Default resources</h2>
            {view.resources.map((resource) => (
              <div key={resource.key} className="cf-well space-y-2 rounded-xl border border-border/60 bg-card p-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[13px] font-semibold text-foreground">{resource.label}</p>
                    <p className="text-[11px] text-muted-foreground">{resource.provider}</p>
                  </div>
                  <StateBadge state={resource.state} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label={`${resource.label} identifier`}
                    value={inputs[resource.key] ?? ""}
                    onChange={(event) => setInputs((current) => ({ ...current, [resource.key]: event.target.value }))}
                    placeholder={resource.value ? "Currently saved — enter to replace" : "Enter resource identifier"}
                    className="h-9 min-w-56 flex-1 text-[12px]"
                  />
                  <Button size="sm" disabled={busy !== null || !(inputs[resource.key] ?? "").trim()} onClick={() => save(resource)}>
                    {busy === `save-${resource.key}` ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : "Verify & save"}
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => discover(resource.provider)}>
                    {busy === `discover-${resource.provider}` ? <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="size-3.5" aria-hidden="true" />}
                    Discover
                  </Button>
                  {resource.value && (
                    <Button size="icon-sm" variant="ghost" aria-label={`Clear ${resource.label}`} disabled={busy !== null} onClick={() => clear(resource)}>
                      <Trash2 className="size-3.5" aria-hidden="true" />
                    </Button>
                  )}
                </div>
                {(options[resource.provider]?.length ?? 0) > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {options[resource.provider].map((option) => (
                      <button
                        key={option.id}
                        type="button"
                        onClick={() => setInputs((current) => ({ ...current, [resource.key]: option.id }))}
                        title={option.label}
                        className="max-w-52 truncate rounded-md border border-border/60 px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                )}
                {hints[resource.provider] && <p className="text-[11px] leading-4 text-muted-foreground">{hints[resource.provider]}</p>}
                {RESOURCE_HELP[resource.key] && (
                  <p className="text-[11px] leading-4 text-muted-foreground/80">{RESOURCE_HELP[resource.key]}</p>
                )}
              </div>
            ))}
          </section>

          <div className="flex items-center gap-2 rounded-lg border border-primary/25 bg-primary/[0.05] px-3 py-2 text-[12px] text-foreground">
            <CheckCircle2 className="size-4 text-primary" aria-hidden="true" />
            Templates only inherit <strong>Verified</strong> resources. Entered IDs stay unverified until a read-only provider check succeeds.
          </div>
        </>
      )}
    </div>
  );
}
