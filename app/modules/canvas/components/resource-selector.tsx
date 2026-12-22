"use client";

import * as React from "react";
import { Loader2, RefreshCw, Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { discoverNodeResources } from "@/app/modules/workflows/actions";
import { filterResourceOptions } from "@modules/canvas/lib/resource-selector";

type Discovery = Awaited<ReturnType<typeof discoverNodeResources>>;

/**
 * Manual ID entry plus opt-in, read-only discovery from the connected account.
 * Discovery runs once when opened (or on Refresh) — never on every render.
 */
export function ResourceSelector({
    workflowId,
    provider,
    label,
    value,
    onChange,
    placeholder,
}: {
    workflowId: string;
    provider: string;
    label: string;
    value: string;
    onChange: (next: string) => void;
    placeholder?: string;
}) {
    const [open, setOpen] = React.useState(false);
    const [discovery, setDiscovery] = React.useState<Discovery | null>(null);
    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [query, setQuery] = React.useState("");

    const load = React.useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            setDiscovery(await discoverNodeResources(workflowId, provider));
        } catch (err) {
            setError(err instanceof Error ? err.message : "Discovery failed.");
        } finally {
            setLoading(false);
        }
    }, [workflowId, provider]);

    const toggle = () => {
        const next = !open;
        setOpen(next);
        if (next && !discovery && !loading) void load();
    };

    const options = filterResourceOptions(discovery?.options ?? [], query);
    const empty = !loading && !error && discovery !== null && options.length === 0;

    return (
        <div className="space-y-1.5">
            <div className="flex gap-1.5">
                <Input
                    value={value}
                    onChange={(event) => onChange(event.target.value)}
                    placeholder={placeholder}
                    aria-label={label}
                    className="h-9 flex-1 font-mono text-[12px]"
                />
                <button
                    type="button"
                    onClick={toggle}
                    aria-expanded={open}
                    aria-label={`Browse ${label.toLowerCase()} options`}
                    className="h-9 shrink-0 rounded-md border border-border/70 px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    {open ? "Hide" : "Browse"}
                </button>
            </div>

            {open && (
                <div className="rounded-md border border-border/60 bg-muted/20 p-2">
                    <div className="flex items-center gap-1.5">
                        <div className="relative flex-1">
                            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                            <input
                                value={query}
                                onChange={(event) => setQuery(event.target.value)}
                                placeholder={`Search ${label.toLowerCase()}…`}
                                aria-label={`Search ${label}`}
                                className="h-7 w-full rounded-md border border-transparent bg-background pl-7 pr-2 text-[11px] outline-none focus:border-border"
                            />
                        </div>
                        <button
                            type="button"
                            onClick={() => void load()}
                            disabled={loading}
                            aria-label="Refresh resources"
                            className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                        >
                            <RefreshCw className={loading ? "size-3.5 animate-spin" : "size-3.5"} aria-hidden="true" />
                        </button>
                    </div>

                    <div className="mt-1.5 max-h-40 overflow-y-auto">
                        {loading && (
                            <p className="flex items-center gap-1.5 px-1 py-2 text-[11px] text-muted-foreground">
                                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Loading…
                            </p>
                        )}
                        {!loading && error && <p role="alert" className="px-1 py-2 text-[11px] text-destructive">{error}</p>}
                        {!loading && !error && discovery && (
                            <>
                                {discovery.state === "auth_failed" && (
                                    <p className="px-1 py-1.5 text-[11px] leading-4 text-destructive">Authentication failed. Fix this connection in Demo workspace or Credentials.</p>
                                )}
                                {discovery.state === "permission_denied" && (
                                    <p className="px-1 py-1.5 text-[11px] leading-4 text-destructive">Permission denied. The connected account cannot list these resources.</p>
                                )}
                                {discovery.state === "provider_unreachable" && (
                                    <p className="px-1 py-1.5 text-[11px] leading-4 text-destructive">Provider unreachable. Retry, or enter the ID manually.</p>
                                )}
                                {discovery.hint && <p className="px-1 py-1 text-[11px] leading-4 text-muted-foreground">{discovery.hint}</p>}
                                {options.map((option) => (
                                    <button
                                        key={option.id}
                                        type="button"
                                        onClick={() => { onChange(option.id); setOpen(false); }}
                                        className="flex w-full flex-col items-start gap-0.5 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-muted/70 focus-visible:bg-muted/70 focus-visible:outline-none"
                                    >
                                        <span className="w-full truncate text-[12px] font-medium text-foreground">{option.label}</span>
                                        {option.label !== option.id && (
                                            <span className="w-full truncate font-mono text-[10px] text-muted-foreground">{option.id}</span>
                                        )}
                                    </button>
                                ))}
                                {empty && (
                                    <p className="px-1 py-2 text-[11px] leading-4 text-muted-foreground">
                                        No resources found. You can still enter an ID manually above.
                                    </p>
                                )}
                            </>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
