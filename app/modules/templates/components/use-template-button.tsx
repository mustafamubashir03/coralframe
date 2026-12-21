"use client";

import { useEffect, useState, useTransition } from "react";
import { CheckCircle2, AlertCircle, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createWorkflowFromTemplate, getTemplateSetup } from "@/app/modules/templates/actions";

type Setup = Awaited<ReturnType<typeof getTemplateSetup>>;

function stateLabel(state: string) {
  return {
    missing: "Missing",
    configured_unverified: "Configured but unverified",
    auth_failed: "Authentication failed",
    permission_denied: "Permission denied",
    provider_unreachable: "Provider unreachable",
    verified: "Verified",
  }[state] ?? state;
}

export function UseTemplateButton({ templateId, label }: { templateId: string; label: string }) {
  const [isPending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);
  const [setup, setSetup] = useState<Setup>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      try {
        const result = await getTemplateSetup(templateId);
        if (!cancelled) setSetup(result);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not check this template.");
      }
    })();
    return () => { cancelled = true; };
  }, [open, templateId]);

  return (
    <>
      <button
        type="button"
        disabled={isPending}
        onClick={() => setOpen(true)}
        className="flex h-8 w-full items-center justify-center rounded-md border border-border/70 bg-background px-3 text-[12px] font-semibold text-foreground transition-colors duration-150 hover:border-primary/40 hover:bg-primary/[0.06] hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isPending ? "Creating…" : label}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Install template</DialogTitle>
            <DialogDescription>
              Existing connections are reused automatically. Only genuinely missing items need attention.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 text-[12px]">
            {error && <p role="alert" className="text-destructive">{error}</p>}
            {!setup && !error && <p className="text-muted-foreground">Checking connections…</p>}
            {setup && (
              <>
                <div className="space-y-1.5">
                  <p className="font-semibold text-foreground">Connections</p>
                  {setup.connections.length === 0 && <p className="text-muted-foreground">No external connections needed.</p>}
                  {setup.connections.map((connection) => (
                    <div key={connection.provider} className="flex items-center justify-between gap-2 rounded-md border border-border/60 px-2.5 py-1.5">
                      <span className="text-foreground">{connection.label}</span>
                      <span className={connection.available ? "flex items-center gap-1 text-emerald-600 dark:text-emerald-400" : "flex items-center gap-1 text-amber-700 dark:text-amber-400"}>
                        {connection.available ? <CheckCircle2 className="size-3.5" aria-hidden="true" /> : <AlertCircle className="size-3.5" aria-hidden="true" />}
                        {connection.available ? `Configured (${connection.source})` : "Needs setup"}
                      </span>
                    </div>
                  ))}
                </div>
                {setup.resources.length > 0 && (
                  <div className="space-y-1.5 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                    <p className="flex items-center gap-1.5 font-semibold text-foreground"><Settings2 className="size-3.5" aria-hidden="true" /> Demo resources</p>
                    {setup.resources.map((resource) => (
                      <div key={resource.key} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-muted-foreground">{resource.label}</span>
                        <span className={resource.state === "verified" ? "flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400" : "flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400"}>
                          {resource.state === "verified" ? <CheckCircle2 className="size-3" aria-hidden="true" /> : <AlertCircle className="size-3" aria-hidden="true" />}
                          {resource.state === "verified" ? "Inherited automatically" : stateLabel(resource.state)}
                        </span>
                      </div>
                    ))}
                    {setup.missingResources.length > 0 && (
                      <p className="pt-1 text-[11px] leading-4 text-muted-foreground">
                        Configure the above once in <a href="/settings" className="font-medium text-primary hover:underline">Demo workspace settings</a>.
                      </p>
                    )}
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground">{setup.nodeCount} steps · {setup.edgeCount} connections · {setup.missingConnections.length} missing connection(s)</p>
              </>
            )}
          </div>
          {error && <DialogFooter><Button variant="ghost" onClick={() => setOpen(false)}>Close</Button></DialogFooter>}
          {!error && (
            <DialogFooter>
              <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button disabled={isPending || !setup} onClick={() => startTransition(async () => createWorkflowFromTemplate(templateId))}>
                {isPending ? "Installing…" : "Install workflow"}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
