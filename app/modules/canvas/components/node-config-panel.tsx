"use client";

import * as React from "react";
import { CheckCircle2, Loader2, Trash2, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select";
import { NodeTile } from "@modules/nodes/components/node-tile";
import { getConfigField, getSampleFields, getNode, splitConfigFields, type ConfigField } from "@modules/nodes/lib";
import { FieldPicker } from "./field-picker";
import { listWorkspaceCredentials } from "@/app/modules/credentials/actions";
import { testWorkflowNode } from "@/app/modules/workflows/actions";
import {
    PINNED_INPUT_KEY,
    SIDE_EFFECT_WARNING,
    SOURCE_LABEL,
    classifyNodeSideEffect,
    parsePinnedInput,
} from "@modules/canvas/lib/test-step";
import {
    CONDITION_OPERATORS,
    OPERATOR_LABELS,
    composeCondition,
    parseCondition,
    type ConditionOperator,
} from "@modules/canvas/lib/condition";
import { OpenRouterModelSelect } from "@modules/openrouter/components/openrouter-model-select";
import { QuickCredentialDialog } from "@modules/credentials/components/quick-credential-dialog";
import { ResourceSelector } from "@modules/canvas/components/resource-selector";
import { resourceSpecFor } from "@modules/canvas/lib/resource-selector";
import { useExecutionOverlay } from "@modules/canvas/components/execution-context";
import { cn } from "@/lib/utils";
import type { WorkflowEdge, WorkflowNode } from "@modules/canvas/lib/types";

const SECRET_FIELD = /token|secret|api[-_]?key|password|signature/i;
const AI_PROVIDERS = new Set(["openrouter", "openai", "anthropic", "google"]);

function upstreamSampleFields(
    node: WorkflowNode,
    nodes: WorkflowNode[],
    edges: WorkflowEdge[]
): string[] {
    const incoming = edges.filter((e) => e.target === node.id);
    const sources = new Set(incoming.map((e) => e.source));
    const fields = new Set<string>();
    for (const sourceId of sources) {
        const source = nodes.find((n) => n.id === sourceId);
        if (source) for (const field of getSampleFields(source.data.nodeType)) fields.add(field);
    }
    return [...fields];
}

export function NodeConfigPanel({
    workflowId,
    node,
    nodes,
    edges,
    onNodeChange,
    onClose,
    onDelete,
}: {
    workflowId: string;
    node: WorkflowNode;
    nodes: WorkflowNode[];
    edges: WorkflowEdge[];
    onNodeChange: (id: string, patch: Partial<WorkflowNode["data"]>) => void;
    onClose: () => void;
    onDelete: (id: string) => void;
}) {
    const definition = getNode(node.data.nodeType);
    const fields = getConfigField(node.data.nodeType);
    const { essential: essentialFields, advanced: advancedFields } = splitConfigFields(fields);
    const upstreamFields = upstreamSampleFields(node, nodes, edges);
    const { overlay } = useExecutionOverlay();
    const liveRun = overlay[node.id];
    const runError = liveRun?.status === "error" ? liveRun.errorMessage : undefined;
    const secretFields = fields.filter((field) => SECRET_FIELD.test(field.key));
    const [credentials, setCredentials] = React.useState<Awaited<ReturnType<typeof listWorkspaceCredentials>>>([]);
    const [quickOpen, setQuickOpen] = React.useState(false);
    const savedPin = typeof node.data.config[PINNED_INPUT_KEY] === "string" ? String(node.data.config[PINNED_INPUT_KEY]) : "";
    const [pinDraft, setPinDraft] = React.useState(savedPin);
    const [pinError, setPinError] = React.useState<string | null>(null);
    const [testing, setTesting] = React.useState(false);
    const [confirmWrite, setConfirmWrite] = React.useState(false);
    const [testResult, setTestResult] = React.useState<Awaited<ReturnType<typeof testWorkflowNode>> | null>(null);
    const sideEffect = classifyNodeSideEffect(node.data.nodeType, node.data.config ?? {});

    const savePin = () => {
        const parsed = parsePinnedInput(pinDraft);
        if (!parsed.ok) {
            setPinError(parsed.error);
            return;
        }
        setPinError(null);
        const canonical = JSON.stringify(parsed.value, null, 2);
        setPinDraft(canonical);
        onNodeChange(node.id, { config: { ...node.data.config, [PINNED_INPUT_KEY]: canonical } });
    };

    const unpin = () => {
        const next = { ...node.data.config };
        delete next[PINNED_INPUT_KEY];
        onNodeChange(node.id, { config: next });
        setPinDraft("");
        setPinError(null);
    };

    const runTest = async () => {
        // First click on a write-capable node only arms the confirmation.
        if (sideEffect === "external_write" && !confirmWrite) {
            setConfirmWrite(true);
            return;
        }
        setTesting(true);
        setTestResult(null);
        try {
            const result = await testWorkflowNode(workflowId, node.id, {
                pinnedInput: pinDraft.trim() ? pinDraft : undefined,
                confirmExternalWrite: confirmWrite,
            });
            setTestResult(result);
        } catch (error) {
            setTestResult({ ok: false, sideEffect, error: error instanceof Error ? error.message : "Test failed." } as never);
        } finally {
            setTesting(false);
            setConfirmWrite(false);
        }
    };
    const isAiNode = node.data.nodeType === "ai";
    const aiProvider = String(node.data.config.provider ?? "openrouter");
    const aiCredentials = credentials.filter((cred) => AI_PROVIDERS.has(cred.provider));
    React.useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const list = await listWorkspaceCredentials(workflowId);
                if (!cancelled) setCredentials(list);
            } catch {
                // Credential listing is non-critical — the panel still works with inline secrets.
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [workflowId]);

    const sharedCredentials = credentials.filter((cred) => !cred.workflowId);
    const scopedCredentials = credentials.filter((cred) => cred.workflowId === workflowId);

    const credentialId = typeof node.data.config.credentialId === "string" ? (node.data.config.credentialId as string) : "";
    const isSecretKey = (key: string) => SECRET_FIELD.test(key) || key === "credentialId";

    const setCredentialId = (id: string) => {
        const next: Record<string, string> = {};
        for (const [key, value] of Object.entries(node.data.config)) {
            if (isSecretKey(key)) continue;
            if (typeof value === "string") next[key] = value;
        }
        if (id) next.credentialId = id;
        onNodeChange(node.id, { config: next });
    };

    const setConfigValue = (key: string, value: string) => {
        onNodeChange(node.id, { config: { ...node.data.config, [key]: value } });
    };

    const insertToken = (key: string, token: string) => {
        const current = String(node.data.config[key] ?? "");
        setConfigValue(key, current ? `${current}{{${token}}}` : `{{${token}}}`);
    };

    const renderField = (field: ConfigField) => {
                        const value = String(node.data.config[field.key] ?? "");
                        const describedBy = `field-${field.key}-help`;
                        const isSecret = SECRET_FIELD.test(field.key);
                        const isCredentialBacked = Boolean(credentialId) && isSecret;

                        // IF conditions are authored with plain-language controls;
                        // the raw expression stays available but is not the default.
                        if (node.data.nodeType === "if" && field.key === "condition") {
                            const parsed = parseCondition(value);
                            return (
                                <div key={field.key} className="space-y-1.5">
                                    <Label className="text-[13px] font-medium text-foreground">Condition</Label>
                                    {parsed ? (
                                        <div className="space-y-1.5">
                                            <Input
                                                list={`condition-fields-${field.key}`}
                                                value={parsed.field}
                                                onChange={(e) => setConfigValue(field.key, composeCondition({ ...parsed, field: e.target.value }))}
                                                placeholder="field, e.g. ai_category"
                                                aria-label="Condition field"
                                                className="h-8 font-mono text-[12px]"
                                            />
                                            <datalist id={`condition-fields-${field.key}`}>
                                                {upstreamFields.map((f) => <option key={f} value={f} />)}
                                                <option value="ai_category" />
                                                <option value="ai_priority" />
                                                <option value="ai_requiresEngineering" />
                                            </datalist>
                                            <select
                                                value={parsed.operator}
                                                onChange={(e) => setConfigValue(field.key, composeCondition({ ...parsed, operator: e.target.value as ConditionOperator }))}
                                                aria-label="Condition operator"
                                                className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-[12px] outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
                                            >
                                                {CONDITION_OPERATORS.map((op) => (
                                                    <option key={op} value={op}>{OPERATOR_LABELS[op]}</option>
                                                ))}
                                            </select>
                                            <Input
                                                value={parsed.value}
                                                onChange={(e) => setConfigValue(field.key, composeCondition({ ...parsed, value: e.target.value }))}
                                                placeholder="value"
                                                aria-label="Condition value"
                                                className="h-8 text-[12px]"
                                            />
                                        </div>
                                    ) : (
                                        <p className="text-[11px] leading-4 text-muted-foreground">
                                            This condition uses a custom expression — edit it below.
                                        </p>
                                    )}
                                    <details>
                                        <summary className="cursor-pointer text-[11px] text-muted-foreground">Raw expression</summary>
                                        <Input
                                            value={value}
                                            onChange={(e) => setConfigValue(field.key, e.target.value)}
                                            placeholder="{{status}} == 'ok'"
                                            aria-label="Raw condition expression"
                                            className="mt-1 h-8 font-mono text-[12px]"
                                        />
                                    </details>
                                </div>
                            );
                        }

                        return (
                            <div key={field.key} className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                    <Label htmlFor={`field-${field.key}`} className="text-[13px] font-medium text-foreground">
                                        {field.label}
                                    </Label>
                                    {isAiNode && field.key === "model" && aiProvider === "openrouter" ? null : (
                                        <FieldPicker
                                            fields={upstreamFields}
                                            onSelect={(token) => insertToken(field.key, token)}
                                        />
                                    )}
                                </div>

                                {field.type === "textarea" ? (
                                    <Textarea
                                        id={`field-${field.key}`}
                                        rows={4}
                                        value={isCredentialBacked ? "" : value}
                                        disabled={isCredentialBacked}
                                        onChange={(e) => setConfigValue(field.key, e.target.value)}
                                        placeholder={isCredentialBacked ? "Provided by credential" : field.placeholder}
                                        aria-describedby={describedBy}
                                        className="font-mono text-[12px] disabled:opacity-60"
                                    />
                                ) : field.type === "select" ? (
                                    <Select
                                        value={value}
                                        onValueChange={(next) => setConfigValue(field.key, next ?? "")}
                                    >
                                        <SelectTrigger id={`field-${field.key}`} aria-describedby={describedBy} className="h-9 text-sm">
                                            <SelectValue placeholder={field.placeholder ?? "Select…"} />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {(field.options ?? []).map((option) => (
                                                <SelectItem key={option} value={option} className="text-sm">
                                                    {option}
                                                </SelectItem>
                                            ))}
                                        </SelectContent></Select>
                                ) : isAiNode && field.key === "model" && aiProvider === "openrouter" ? (
                                    <OpenRouterModelSelect value={value} onChange={(next) => setConfigValue(field.key, next)} />
                                ) : resourceSpecFor(node.data.nodeType, field.key) ? (
                                    <ResourceSelector
                                        workflowId={workflowId}
                                        provider={resourceSpecFor(node.data.nodeType, field.key)!.provider}
                                        label={resourceSpecFor(node.data.nodeType, field.key)!.label}
                                        value={value}
                                        onChange={(next) => setConfigValue(field.key, next)}
                                        placeholder={field.placeholder}
                                    />
                                ) : (
                                    <Input
                                        id={`field-${field.key}`}
                                        value={isCredentialBacked ? "" : value}
                                        disabled={isCredentialBacked}
                                        onChange={(e) => setConfigValue(field.key, e.target.value)}
                                        placeholder={isCredentialBacked ? "Provided by credential" : field.placeholder}
                                        aria-describedby={describedBy}
                                        className="h-9 text-sm disabled:opacity-60"
                                    />
                                )}
                            </div>
                        );
    };

    return (
        <aside
            aria-label="Step inspector"
            className="flex h-full w-80 shrink-0 flex-col border-l border-border/70 bg-background"
        >
            <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border/70 px-4">
                <NodeTile type={node.data.nodeType} size="xs" />
                <Input
                    aria-label="Step name"
                    value={node.data.label}
                    onChange={(e) => onNodeChange(node.id, { label: e.target.value })}
                    className="h-8 min-w-0 flex-1 border-transparent bg-transparent px-1.5 text-[13px] font-semibold shadow-none focus-visible:border-border focus-visible:bg-background"
                />
                {liveRun?.status === "running" && (
                    <Loader2 className="size-4 shrink-0 animate-spin text-amber-500" aria-label="Running" role="status" />
                )}
                {liveRun?.status === "success" && (
                    <CheckCircle2 className="size-4 shrink-0 text-emerald-500" aria-label="Step succeeded" />
                )}
                {liveRun?.status === "error" && (
                    <XCircle className="size-4 shrink-0 text-destructive" aria-label="Step failed" />
                )}
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close inspector"
                    className="flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                    <X className="size-4" aria-hidden="true" />
                </button>
            </header>

            <div className="flex-1 space-y-4 overflow-y-auto p-4">
                <p className="text-[11px] leading-4 text-muted-foreground">
                    {definition?.description ?? definition?.label}
                </p>

                {upstreamFields.length > 0 && (
                    <div className="rounded-md border border-border/60 bg-muted/20 px-2.5 py-2">
                        <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Available state</p>
                        <div className="mt-1 flex flex-wrap gap-1">
                            {upstreamFields.map((field) => (
                                <code key={field} className="rounded bg-background px-1 py-0.5 font-mono text-[10px] text-foreground">{`{{${field}}}`}</code>
                            ))}
                        </div>
                    </div>
                )}

                {(secretFields.length > 0 || isAiNode) && (
                    <div className="space-y-1.5 rounded-lg border border-border/60 bg-muted/20 p-3">
                        <div className="flex items-center justify-between gap-2">
                            <Label htmlFor="node-credential" className="text-[12px] font-semibold text-foreground">
                                {isAiNode ? "AI provider credential" : "Credential"}
                            </Label>
                            <button
                                type="button"
                                onClick={() => setQuickOpen(true)}
                                className="text-[11px] font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            >
                                + Add for this workflow
                            </button>
                        </div>
                        <select
                            id="node-credential"
                            value={credentialId}
                            onChange={(e) => setCredentialId(e.target.value)}
                            className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
                        >
                            <option value="">Inline secret (not encrypted)</option>
                            {scopedCredentials.length > 0 && (
                                <optgroup label="This workflow">
                                    {(isAiNode
                                        ? scopedCredentials.filter((cred) => AI_PROVIDERS.has(cred.provider))
                                        : scopedCredentials
                                    ).map((cred) => (
                                        <option key={cred.id} value={cred.id}>{cred.name} ({cred.provider})</option>
                                    ))}
                                </optgroup>
                            )}
                            {sharedCredentials.length > 0 && (
                                <optgroup label="Workspace (all workflows)">
                                    {(isAiNode
                                        ? sharedCredentials.filter((cred) => AI_PROVIDERS.has(cred.provider))
                                        : sharedCredentials
                                    ).map((cred) => (
                                        <option key={cred.id} value={cred.id}>{cred.name} ({cred.provider})</option>
                                    ))}
                                </optgroup>
                            )}
                        </select>
                        {isAiNode && aiCredentials.length === 0 && (
                            <p className="text-[11px] leading-4 text-muted-foreground">
                                No AI credentials here yet — use &ldquo;Add for this workflow&rdquo; above, or add one in{" "}
                                <a href="/credentials" className="text-primary hover:underline">Credentials</a>.
                            </p>
                        )}
                        {credentialId && (
                            <p className="text-[11px] leading-4 text-muted-foreground">
                                {isAiNode ? "API key is sourced from this credential — never stored on the node." : "Secret fields below are sourced from this credential and are not stored on the node."}
                            </p>
                        )}
                    </div>
                )}

                {runError && (
                    <div
                        role="alert"
                        className="rounded-lg border border-destructive/30 bg-destructive/[0.08] px-3 py-2 text-[12px] leading-4 text-destructive"
                    >
                        <span className="font-semibold">Last run failed. </span>
                        {runError}
                    </div>
                )}

                {fields.length === 0 ? (
                    <p className="text-[13px] text-muted-foreground">
                        This step needs no configuration.
                    </p>
                ) : (
                    <>
                        {essentialFields.map(renderField)}
                        {advancedFields.length > 0 && (
                            <details className="rounded-lg border border-border/60 bg-muted/10 px-3 py-2">
                                <summary className="cursor-pointer select-none text-[11px] font-semibold uppercase tracking-wide text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                    Advanced ({advancedFields.length})
                                </summary>
                                <div className="mt-3 space-y-4">
                                    {advancedFields.map(renderField)}
                                </div>
                            </details>
                        )}
                    </>
                )}
            </div>

            <div className="space-y-2 border-t border-border/70 p-4">
                <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-foreground">Test this step</span>
                    <Button
                        type="button"
                        size="sm"
                        variant={confirmWrite ? "destructive" : "outline"}
                        onClick={() => void runTest()}
                        disabled={testing}
                    >
                        {testing ? (
                            <><Loader2 className="size-3.5 animate-spin" aria-hidden="true" /> Testing…</>
                        ) : confirmWrite ? "Confirm test" : "Test"}
                    </Button>
                </div>

                {sideEffect !== "read_only" && (
                    <p className={cn("text-[11px] leading-4", sideEffect === "external_write" ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
                        {SIDE_EFFECT_WARNING[sideEffect]}
                    </p>
                )}

                <details className="rounded-md border border-border/60 bg-muted/20 px-2.5 py-2">
                    <summary className="cursor-pointer select-none text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        Pinned input {savedPin ? "· saved" : ""}
                    </summary>
                    <div className="mt-2 space-y-2">
                        <Textarea
                            rows={5}
                            value={pinDraft}
                            onChange={(e) => { setPinDraft(e.target.value); setPinError(null); }}
                            placeholder={'{\n  "ticketId": "CF-DEMO-001"\n}'}
                            aria-label="Pinned input JSON"
                            className="cf-well font-mono text-[11px]"
                        />
                        {pinError && <p role="alert" className="text-[11px] leading-4 text-destructive">{pinError}</p>}
                        <div className="flex flex-wrap gap-1.5">
                            <Button type="button" size="sm" variant="secondary" onClick={savePin}>Save pin</Button>
                            <Button type="button" size="sm" variant="ghost" onClick={() => { setPinDraft(savedPin); setPinError(null); }} disabled={!savedPin}>Reset</Button>
                            <Button type="button" size="sm" variant="ghost" onClick={unpin} disabled={!savedPin}>Unpin</Button>
                        </div>
                        <p className="text-[10px] leading-4 text-muted-foreground">
                            Used by Test only — real runs ignore pins. Upstream nodes are not executed; without a pin, the last stored step input is used.
                        </p>
                    </div>
                </details>

                {testResult && (() => {
                    const result = testResult;
                    if (result.ok) {
                        return (
                            <div className="space-y-1 rounded-md border border-emerald-500/30 bg-emerald-500/[0.06] px-2.5 py-2">
                                <p className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                                    Step succeeded · {SOURCE_LABEL[result.inputSource]}
                                    {result.branch ? ` · branch ${result.branch}` : ""}
                                </p>
                                <details>
                                    <summary className="cursor-pointer text-[10px] font-medium text-muted-foreground">Input</summary>
                                    <pre className="mt-1 max-h-40 overflow-auto rounded bg-background p-2 font-mono text-[10px]">{JSON.stringify(result.input, null, 2)}</pre>
                                </details>
                                <details open>
                                    <summary className="cursor-pointer text-[10px] font-medium text-muted-foreground">Output</summary>
                                    <pre className="mt-1 max-h-48 overflow-auto rounded bg-background p-2 font-mono text-[10px]">{JSON.stringify(result.output, null, 2)}</pre>
                                </details>
                            </div>
                        );
                    }
                    return (
                        <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/[0.06] px-2.5 py-2 text-[11px] leading-4 text-destructive">
                            {String(result.error)}
                        </div>
                    );
                })()}
            </div>

            <QuickCredentialDialog
                workflowId={workflowId}
                open={quickOpen}
                onOpenChange={setQuickOpen}
                onCreated={async (credentialId) => {
                    setCredentials(await listWorkspaceCredentials(workflowId));
                    setCredentialId(credentialId);
                }}
            />

            <footer className="flex shrink-0 items-center justify-between border-t border-border/70 p-3">
                <span className="text-[10px] font-mono uppercase tracking-wide text-muted-foreground/70">
                    {node.data.nodeType}
                </span>
                <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => onDelete(node.id)}
                    className="h-8 gap-1.5 text-[12px] text-destructive hover:bg-destructive/10 hover:text-destructive"
                >
                    <Trash2 className="size-3.5" aria-hidden="true" />
                    Delete step
                </Button>
            </footer>
        </aside>
    );
}
