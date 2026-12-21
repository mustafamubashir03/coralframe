"use client";

import { useEffect, useState, useTransition, type FormEvent } from "react";
import { ChevronDown, Eye, EyeOff, KeyRound, Plus, Trash2, TriangleAlert } from "lucide-react";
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
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  listWorkspaceCredentials,
  createWorkspaceCredential,
  deleteWorkspaceCredential,
  testWorkspaceCredential,
} from "@/app/modules/credentials/actions";

type Credential = Awaited<ReturnType<typeof listWorkspaceCredentials>>[number];

import { PROVIDERS, detectToken, providerLabel, providerField } from "@/app/modules/credentials/lib/providers";

export function CredentialsClient() {
  const [credentials, setCredentials] = useState<Credential[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [testState, setTestState] = useState<Record<string, { status: "idle" | "running" | "ok" | "error"; message?: string }>>({});

  const [name, setName] = useState(PROVIDERS[0].defaultName);
  const [provider, setProvider] = useState(PROVIDERS[0].id);
  const [fieldKey, setFieldKey] = useState(PROVIDERS[0].field);
  const [fieldValue, setFieldValue] = useState("");
  const [showValue, setShowValue] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const list = await listWorkspaceCredentials();
        if (!cancelled) setCredentials(list);
      } catch (error) {
        if (!cancelled) setLoadError(error instanceof Error ? error.message : "Couldn't load credentials.");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const spec = PROVIDERS.find((entry) => entry.id === provider) ?? PROVIDERS[PROVIDERS.length - 1];
  const effectiveField = fieldKey.trim() || spec.field;
  const detected = detectToken(fieldValue);
  const tokenMismatch = detected && detected.specId !== provider ? detected : null;

  // A friendly nudge when the label and the selected provider disagree —
  // e.g. "GitHub token" with an sk-or-v1- value, the exact mistake this fixes.
  const nameMismatch = PROVIDERS.find(
    (entry) => entry.id !== provider && name.trim().toLowerCase().includes(entry.label.toLowerCase()),
  );

  const resetForm = () => {
    const first = PROVIDERS[0];
    setName(first.defaultName);
    setProvider(first.id);
    setFieldKey(first.field);
    setFieldValue("");
    setShowValue(false);
    setAdvancedOpen(false);
    setFormError(null);
  };

  const changeProvider = (id: string) => {
    const next = PROVIDERS.find((entry) => entry.id === id) ?? PROVIDERS[PROVIDERS.length - 1];
    setProvider(next.id);
    setFieldKey(next.field);
    // Replace auto-suggested names, keep anything the user wrote themselves.
    setName((current) =>
      PROVIDERS.some((entry) => current.trim() === entry.defaultName) || !current.trim()
        ? next.defaultName
        : current,
    );
    setFieldValue("");
    setShowValue(false);
    setFormError(null);
  };

  const runTest = (id: string) => {
    setTestState((current) => ({ ...current, [id]: { status: "running" } }));
    startTransition(async () => {
      try {
        const result = await testWorkspaceCredential(id);
        setTestState((current) => ({
          ...current,
          [id]: result.ok ? { status: "ok" } : { status: "error", message: result.error },
        }));
      } catch (error) {
        setTestState((current) => ({
          ...current,
          [id]: { status: "error", message: error instanceof Error ? error.message : "Test failed." },
        }));
      }
    });
  };

  const handleCreate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);

    const secret = fieldValue.trim();
    if (!secret) {
      setFormError("Paste the secret value to continue.");
      return;
    }

    const finalName = name.trim() || spec.defaultName;
    startTransition(async () => {
      try {
        const result = await createWorkspaceCredential(finalName, provider, { [effectiveField]: secret });
        if (!result.ok) {
          setFormError(result.error);
          return;
        }
        setCredentials(await listWorkspaceCredentials());
        setCreateOpen(false);
        resetForm();
        // Verify immediately so the user knows the key works before they wire a node.
        if (result.credential?.id) runTest(result.credential.id);
      } catch (error) {
        setFormError(error instanceof Error ? error.message : "Couldn't save the credential.");
      }
    });
  };

  const handleDelete = (id: string) => {
    startTransition(async () => {
      await deleteWorkspaceCredential(id);
      setCredentials(await listWorkspaceCredentials());
      setDeleteId(null);
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-end justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground">Credentials</h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            Pick a provider, paste its key, and we encrypt it. Nodes reference it by name — the secret never
            leaves the server.
          </p>
        </div>
        <Dialog open={createOpen} onOpenChange={(open) => { setCreateOpen(open); if (!open) resetForm(); }}>
          <DialogTrigger render={<Button className="h-9 gap-1.5 text-[13px] font-semibold"><Plus className="size-4" aria-hidden="true" />Add credential</Button>} />
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Add a credential</DialogTitle>
              <DialogDescription>
                Choose where the key comes from — we&apos;ll handle the field name it needs. Nothing can be read back after saving.
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleCreate} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="cred-provider">1. Provider</Label>
                <select
                  id="cred-provider"
                  aria-label="Provider"
                  value={provider}
                  onChange={(event) => changeProvider(event.target.value)}
                  className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {PROVIDERS.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.label}</option>
                  ))}
                </select>
                <p className="text-[11px] leading-4 text-muted-foreground">{spec.help}</p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cred-value">2. Secret value</Label>
                <div className="relative">
                  <Input
                    id="cred-value"
                    type={showValue ? "text" : "password"}
                    autoComplete="off"
                    spellCheck={false}
                    value={fieldValue}
                    onChange={(event) => setFieldValue(event.target.value)}
                    placeholder={spec.placeholder}
                    className="pr-10 font-mono text-[13px]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowValue((shown) => !shown)}
                    aria-label={showValue ? "Hide secret" : "Show secret"}
                    className="absolute right-1 top-1 flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {showValue ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cred-name">3. Name <span className="font-normal text-muted-foreground">(just a label)</span></Label>
                <Input
                  id="cred-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={spec.defaultName}
                />
              </div>

              <div className="rounded-lg border border-border/70 bg-muted/30 px-3 py-2.5 text-[11px] leading-5 text-muted-foreground">
                Saved as <span className="font-medium text-foreground">{finalNameLabel(name, spec.defaultName)}</span>
                {" · "}{spec.label} · field <code className="rounded bg-background px-1 py-0.5 font-mono text-foreground">{effectiveField}</code>
              </div>

              {tokenMismatch && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2 text-[11px] leading-4 text-amber-700 dark:text-amber-400">
                  <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
                  <span className="flex-1">
                    That looks like a <strong>{tokenMismatch.label}</strong> key, but the provider is <strong>{spec.label}</strong>.
                  </span>
                  <button
                    type="button"
                    onClick={() => changeProvider(tokenMismatch.specId)}
                    className="font-semibold underline underline-offset-2 hover:no-underline"
                  >
                    Switch to {tokenMismatch.label}
                  </button>
                </div>
              )}

              {!tokenMismatch && nameMismatch && (
                <p className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/[0.07] px-3 py-2 text-[11px] leading-4 text-amber-700 dark:text-amber-400">
                  <TriangleAlert className="mt-px size-4 shrink-0" aria-hidden="true" />
                  The name mentions {nameMismatch.label}, but the provider is {spec.label}. Double-check before saving.
                </p>
              )}

              <div className="border-t border-border/60 pt-2">
                <button
                  type="button"
                  onClick={() => setAdvancedOpen((open) => !open)}
                  aria-expanded={advancedOpen}
                  className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ChevronDown className={`size-3.5 transition-transform ${advancedOpen ? "rotate-180" : ""}`} aria-hidden="true" />
                  Advanced: change field name
                </button>
                {advancedOpen && (
                  <div className="mt-2 space-y-1.5">
                    <Label htmlFor="cred-key">Field name</Label>
                    <Input
                      id="cred-key"
                      value={fieldKey}
                      onChange={(event) => setFieldKey(event.target.value)}
                      placeholder={spec.field}
                      className="font-mono text-[12px]"
                    />
                    <p className="text-[11px] leading-4 text-muted-foreground">
                      Executors read <code className="font-mono">{spec.field}</code> by default for {spec.label}.
                      Only change this if a node was configured with a different key.
                    </p>
                  </div>
                )}
              </div>

              {formError && <p role="alert" className="text-[12px] leading-4 text-destructive">{formError}</p>}

              <DialogFooter>
                <Button type="button" variant="ghost" onClick={() => { setCreateOpen(false); resetForm(); }}>Cancel</Button>
                <Button type="submit" disabled={isPending} className="gap-1.5">
                  {isPending ? "Encrypting…" : "Save & test"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {loadError && <p role="alert" className="text-[13px] text-destructive">{loadError}</p>}
      {credentials === null && !loadError && (
        <p className="text-[13px] text-muted-foreground">Loading credentials…</p>
      )}

      {credentials?.length === 0 && (
        <div className="rounded-xl border border-border/70 bg-card p-10 text-center">
          <KeyRound className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
          <p className="mt-3 text-sm font-medium text-foreground">No credentials stored</p>
          <p className="mt-1 text-[12px] text-muted-foreground">Add a provider key above, then pick it in any node&apos;s settings.</p>
        </div>
      )}

      {credentials && credentials.length > 0 && (
        <ul className="cf-raised divide-y divide-border/60 overflow-hidden rounded-xl border border-border/70 bg-card">
          {credentials.map((cred) => {
            const state = testState[cred.id];
            return (
              <li key={cred.id} className="flex items-center justify-between gap-4 px-4 py-3.5">
                <div className="min-w-0 flex items-center gap-3">
                  <span className="tile-raised flex size-9 items-center justify-center rounded-lg text-primary">
                    <KeyRound className="size-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold text-foreground">{cred.name}</p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {providerLabel(cred.provider)} · field <code className="font-mono">{providerField(cred.provider)}</code>
                      {" · "}{cred.workflowId ? "this workflow only" : "all workflows"}
                      {" · "}
                      <span className={
                        state?.status === "ok"
                          ? "text-emerald-600 dark:text-emerald-400"
                          : state?.status === "error"
                            ? "text-destructive"
                            : undefined
                      }>
                        {state?.status === "ok" ? "Connected" : state?.status === "error" ? "Not working" : "Not tested"}
                      </span>
                    </p>
                    {state?.status === "error" && state.message && (
                      <p role="alert" className="mt-0.5 truncate text-[10px] leading-4 text-destructive" title={state.message}>{state.message}</p>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => runTest(cred.id)}
                    disabled={state?.status === "running"}
                    title="Check this key with its provider"
                    className="h-8 rounded-md border border-border/70 px-2 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/30 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
                  >
                    {state?.status === "running" ? "Testing…" : state?.status === "ok" ? "Retest" : "Test"}
                  </button>
                  <AlertDialog open={deleteId === cred.id} onOpenChange={(open) => setDeleteId(open ? cred.id : null)}>
                    <button
                      type="button"
                      aria-label={`Delete ${cred.name}`}
                      onClick={() => setDeleteId(cred.id)}
                      className="flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                    </button>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Delete credential?</AlertDialogTitle>
                        <AlertDialogDescription>
                          <span className="font-semibold text-foreground">{cred.name}</span>
                          {" "}will be removed permanently. Nodes referencing it will fail until you update them.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel disabled={isPending}>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={() => handleDelete(cred.id)} disabled={isPending} className="bg-destructive text-white hover:bg-destructive/90 focus-visible:ring-destructive">
                          Delete
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function finalNameLabel(name: string, fallback: string) {
  return name.trim() || fallback;
}
