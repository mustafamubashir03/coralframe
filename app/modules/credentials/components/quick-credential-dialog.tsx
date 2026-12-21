"use client";

import { useState, type FormEvent } from "react";
import { KeyRound, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { createWorkspaceCredential } from "@/app/modules/credentials/actions";
import { PROVIDERS, detectToken } from "@/app/modules/credentials/lib/providers";

/**
 * Inline credential creation from a node's inspector. The new credential is
 * scoped to this workflow, so it cannot be selected from any other automation.
 */
export function QuickCredentialDialog({
  workflowId,
  open,
  onOpenChange,
  onCreated,
}: {
  workflowId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (credentialId: string) => void;
}) {
  const [provider, setProvider] = useState(PROVIDERS[0].id);
  const [name, setName] = useState(PROVIDERS[0].defaultName);
  const [secret, setSecret] = useState("");
  const [fieldKey, setFieldKey] = useState(PROVIDERS[0].field);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const spec = PROVIDERS.find((entry) => entry.id === provider) ?? PROVIDERS[PROVIDERS.length - 1];
  const detected = detectToken(secret);
  const mismatch = detected && detected.specId !== provider ? detected : null;

  const changeProvider = (id: string) => {
    const next = PROVIDERS.find((entry) => entry.id === id) ?? PROVIDERS[PROVIDERS.length - 1];
    setProvider(next.id);
    setFieldKey(next.field);
    setName((current) =>
      PROVIDERS.some((entry) => entry.id === current.trim() || entry.defaultName === current.trim()) || !current.trim()
        ? next.defaultName
        : current,
    );
    setSecret("");
    setError(null);
  };

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    if (!secret.trim()) {
      setError("Paste the secret value.");
      return;
    }
    setSaving(true);
    try {
      const result = await createWorkspaceCredential(
        name.trim() || spec.defaultName,
        provider,
        { [fieldKey.trim() || spec.field]: secret.trim() },
        workflowId,
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onCreated(result.credential.id);
      setSecret("");
      setName(PROVIDERS[0].defaultName);
      setProvider(PROVIDERS[0].id);
      setFieldKey(PROVIDERS[0].field);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the credential.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <span className="tile-raised flex size-7 items-center justify-center rounded-lg text-primary">
              <KeyRound className="size-4" aria-hidden="true" />
            </span>
            Add credential for this workflow
          </DialogTitle>
          <DialogDescription>
            Stored encrypted and usable only by this automation. It will be selected automatically below.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="quick-provider">Provider</Label>
            <select
              id="quick-provider"
              value={provider}
              onChange={(event) => changeProvider(event.target.value)}
              className="cf-well flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
            >
              {PROVIDERS.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.label}</option>
              ))}
            </select>
            <p className="text-[11px] leading-4 text-muted-foreground">{spec.help}</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="quick-secret">Secret</Label>
            <Input
              id="quick-secret"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={secret}
              onChange={(event) => setSecret(event.target.value)}
              placeholder={spec.placeholder}
              className="cf-well font-mono text-[13px]"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="quick-name">Name <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input
              id="quick-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={spec.defaultName}
              className="cf-well"
            />
          </div>
          <p className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2 text-[11px] leading-4 text-muted-foreground">
            Scope: <span className="font-medium text-foreground">this workflow only</span> · field{" "}
            <code className="font-mono text-foreground">{fieldKey.trim() || spec.field}</code>
          </p>
          {mismatch && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2 text-[11px] text-amber-700 dark:text-amber-400">
              <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
              <span className="flex-1">That looks like a {mismatch.label} key, but the provider is {spec.label}.</span>
              <button type="button" onClick={() => changeProvider(mismatch.specId)} className="font-semibold underline underline-offset-2">
                Switch
              </button>
            </div>
          )}
          {error && <p role="alert" className="text-[12px] text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={saving}>{saving ? "Encrypting…" : "Save & select"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
