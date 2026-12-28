import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Layers,
  Loader2,
  Mail,
  Search,
  Send,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { api } from "@/lib/api.ts";
import { Button } from "@/components/ui/button.tsx";
import { Badge } from "@/components/ui/badge.tsx";
import { Checkbox } from "@/components/ui/checkbox.tsx";
import { Input } from "@/components/ui/input.tsx";
import { Label } from "@/components/ui/label.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select.tsx";
import { cn } from "@/lib/utils.ts";

type TemplateCheckResult = {
  id: number;
  name: string;
  subject: string;
  sizeKb: number;
  trackedSizeKb: number;
  linkCount: number;
  hasUnsubscribe: boolean;
  status: "ok" | "warning" | "blocked";
  problems: string[];
  warnings: string[];
};

type BatchSendResult = {
  id: number;
  name: string;
  status: "sent" | "blocked" | "failed";
  problems?: string[];
  warnings?: string[];
  error?: string;
};

interface MultiTemplateTestModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  templates: any[];
  initialSelectedIds?: number[];
  initialTestEmail?: string;
  initialFromEmail?: string;
  initialReplyToEmail?: string;
  actionMode?: "test" | "combine";
  onCombineApply?: (combined: { html: string; totalSizeKb: number; templates: { id: number; name: string; subject: string }[]; warnings: string[]; problems: string[] }) => void;
}

export default function MultiTemplateTestModal({
  open,
  onOpenChange,
  templates,
  initialSelectedIds,
  initialTestEmail = "",
  initialFromEmail = "",
  initialReplyToEmail = "",
  actionMode = "test",
  onCombineApply,
}: MultiTemplateTestModalProps) {
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [search, setSearch] = useState("");
  const [testEmail, setTestEmail] = useState(initialTestEmail);
  const [fromEmail, setFromEmail] = useState(initialFromEmail);
  const [replyToEmail, setReplyToEmail] = useState(initialReplyToEmail);
  const [sendMode, setSendMode] = useState<"separate" | "combined">("separate");
  const [checks, setChecks] = useState<Record<number, TemplateCheckResult>>({});
  const [sendResults, setSendResults] = useState<{ emailsSent: number; mode: "separate" | "combined"; combinedSizeKb?: number; results: BatchSendResult[]; warnings?: string[] } | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  const { data: senders } = useQuery({
    queryKey: ["senders-for-multi-test"],
    queryFn: () => api.senders.list(),
    enabled: open && actionMode === "test",
  });

  useEffect(() => {
    if (!open) return;
    setSendResults(null);
    setExpandedId(null);
    setSearch("");
    setSelectedIds(
      initialSelectedIds && initialSelectedIds.length > 0
        ? initialSelectedIds
        : actionMode === "combine"
          ? []
          : templates.map((t) => t.id),
    );
    setTestEmail(initialTestEmail || "");
    setReplyToEmail(initialReplyToEmail || "");
    if (initialFromEmail) setFromEmail(initialFromEmail);
  }, [open, initialSelectedIds, initialTestEmail, initialFromEmail, initialReplyToEmail, actionMode, templates]);

  useEffect(() => {
    if (!open || fromEmail || !senders?.length) return;
    const preferred =
      senders.find((s) => s.email.toLowerCase().includes("talentpulse")) ??
      senders.find((s) => s.email.includes("@")) ??
      senders[0];
    if (preferred?.email) setFromEmail(preferred.email);
  }, [open, senders, fromEmail]);

  const checkMutation = useMutation({
    mutationFn: (ids: number[]) => api.templates.checkBatch(ids),
    onSuccess: (data) => {
      const next: Record<number, TemplateCheckResult> = {};
      for (const r of data.results) next[r.id] = r;
      setChecks(next);
    },
    onError: (err: any) => toast.error(err.message || "Failed to run template check."),
  });

  // Automatically check every template when the modal opens so health badges are immediately visible (zero emails sent).
  useEffect(() => {
    if (!open || templates.length === 0) return;
    const ids = templates.slice(0, 25).map((t) => t.id);
    checkMutation.mutate(ids);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, templates.length]);

  const sendBatchMutation = useMutation({
    mutationFn: () => {
      const sender = senders?.find((s) => s.email === fromEmail);
      return api.templates.sendTestBatch({
        templateIds: selectedIds,
        testEmail: testEmail.trim(),
        mode: sendMode,
        fromEmail: fromEmail.trim(),
        fromName: sender?.name || "Talent Pulse by Career141",
        replyToEmail: replyToEmail.trim() || undefined,
      });
    },
    onSuccess: (data) => {
      setSendResults(data);
      const sentCount = data.results.filter((r) => r.status === "sent").length;
      const blockedCount = data.results.filter((r) => r.status === "blocked").length;
      if (data.mode === "combined") {
        toast.success(`Combined test email with ${data.results.length} template(s) sent (${data.combinedSizeKb} KB).`);
      } else {
        toast.success(`Sent ${data.emailsSent} test email(s) across ${sentCount} template(s).`);
      }
      if (blockedCount > 0) {
        toast.warning(`${blockedCount} template(s) have blocking QA issues — inspect details below.`);
      }
      for (const w of data.warnings ?? []) toast.warning(w, { duration: 8000 });
    },
    onError: (err: any) => toast.error(err.message || "Failed to send test templates.", { duration: 7000 }),
  });

  const combineMutation = useMutation({
    mutationFn: () => api.templates.combine(selectedIds),
    onSuccess: (data) => {
      onCombineApply?.(data);
      toast.success(`Combined ${data.templates.length} templates (${data.totalSizeKb} KB) into this campaign.`);
      if (data.warnings?.length) {
        for (const w of data.warnings) toast.warning(w, { duration: 8000 });
      }
      onOpenChange(false);
    },
    onError: (err: any) => toast.error(err.message || "Failed to combine templates."),
  });

  const filteredTemplates = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return templates;
    return templates.filter(
      (t) =>
        String(t.name ?? "").toLowerCase().includes(q) ||
        String(t.subject ?? "").toLowerCase().includes(q),
    );
  }, [templates, search]);

  const toggleId = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectAllFiltered = () => {
    const ids = filteredTemplates.slice(0, 25).map((t) => t.id);
    setSelectedIds((prev) => Array.from(new Set([...prev, ...ids])).slice(0, 25));
  };

  const selectedSummary = useMemo(() => {
    let ok = 0;
    let warning = 0;
    let blocked = 0;
    let totalKb = 0;
    for (const id of selectedIds) {
      const c = checks[id];
      if (!c) continue;
      totalKb += c.sizeKb;
      if (c.status === "ok") ok++;
      else if (c.status === "warning") warning++;
      else blocked++;
    }
    return { ok, warning, blocked, totalKb: Number(totalKb.toFixed(1)) };
  }, [selectedIds, checks]);

  const sendResultById = useMemo(() => {
    const m: Record<number, BatchSendResult> = {};
    for (const r of sendResults?.results ?? []) m[r.id] = r;
    return m;
  }, [sendResults]);

  const handlePrimaryAction = () => {
    if (actionMode === "combine") {
      if (selectedIds.length < 2) {
        toast.error("Select at least 2 templates to combine.");
        return;
      }
      combineMutation.mutate();
      return;
    }
    if (selectedIds.length === 0) {
      toast.error("Select at least one template.");
      return;
    }
    if (!testEmail.trim() || !testEmail.includes("@")) {
      toast.error("Enter a valid test email address.");
      return;
    }
    sendBatchMutation.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl max-h-[90vh] flex flex-col gap-4 overflow-hidden">
        <DialogHeader className="border-b pb-3 shrink-0">
          <DialogTitle className="flex items-center gap-2 text-lg">
            {actionMode === "combine" ? (
              <>
                <Layers className="size-5 text-emerald-600" />
                Combine Multiple Templates into 1 Campaign Email
              </>
            ) : (
              <>
                <FlaskConical className="size-5 text-amber-600" />
                Test &amp; Check Multiple Templates
              </>
            )}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {actionMode === "combine"
              ? "Select 2 or more templates to stack cleanly into a single email with one unified unsubscribe link."
              : "Check every template for spam/link/size issues and send 1, 2, 3, or all 12 templates to your test inbox before starting any campaign."}
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto space-y-4 pr-1 min-h-0">
          {/* Controls (test mode only) */}
          {actionMode === "test" && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5 rounded-lg border bg-muted/20">
              <div className="space-y-1.5 md:col-span-2">
                <Label className="text-xs font-semibold">
                  Test Email Recipient(s) <span className="text-muted-foreground font-normal">(up to 5 comma-separated)</span>
                </Label>
                <Input
                  type="text"
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                  placeholder="sanjeev@career141.com"
                  className="h-9 text-sm bg-background"
                />
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-semibold">Send Mode</Label>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSendMode("separate")}
                    className={cn(
                      "px-2.5 py-2 rounded-md border text-left text-xs transition-colors cursor-pointer",
                      sendMode === "separate"
                        ? "border-emerald-600 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200 font-semibold"
                        : "border-border bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <div className="flex items-center gap-1.5">
                      <Mail className="size-3.5 shrink-0" />
                      Separate emails
                    </div>
                    <div className="text-[10px] font-normal opacity-80 mt-0.5">1 email per template (best)</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSendMode("combined")}
                    className={cn(
                      "px-2.5 py-2 rounded-md border text-left text-xs transition-colors cursor-pointer",
                      sendMode === "combined"
                        ? "border-amber-600 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200 font-semibold"
                        : "border-border bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <div className="flex items-center gap-1.5">
                      <Layers className="size-3.5 shrink-0" />
                      All in 1 email
                    </div>
                    <div className="text-[10px] font-normal opacity-80 mt-0.5">Combined QA bundle</div>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2">
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">From Sender</Label>
                  <Select value={fromEmail} onValueChange={setFromEmail}>
                    <SelectTrigger className="h-9 text-xs bg-background">
                      <SelectValue placeholder="Choose verified sender" />
                    </SelectTrigger>
                    <SelectContent>
                      {(senders ?? [])
                        .filter((s) => s.email.includes("@"))
                        .map((s) => (
                          <SelectItem key={s.id} value={s.email} className="text-xs">
                            {s.name} &lt;{s.email}&gt;
                          </SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs font-semibold">Reply-To <span className="text-muted-foreground font-normal">(optional)</span></Label>
                  <Input
                    type="email"
                    value={replyToEmail}
                    onChange={(e) => setReplyToEmail(e.target.value)}
                    placeholder="hello@career141.com"
                    className="h-8 text-xs bg-background"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Selection toolbar + summary */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="size-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search templates..."
                className="h-8 pl-8 text-xs"
              />
            </div>
            <div className="flex items-center gap-1.5">
              <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={selectAllFiltered}>
                Select All ({filteredTemplates.length})
              </Button>
              <Button type="button" variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setSelectedIds([])}>
                Clear
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-xs gap-1"
                disabled={checkMutation.isPending || selectedIds.length === 0}
                onClick={() => checkMutation.mutate(selectedIds)}
              >
                {checkMutation.isPending ? <Loader2 className="size-3 animate-spin" /> : <ShieldCheck className="size-3" />}
                Re-check
              </Button>
            </div>
          </div>

          {/* Live health summary strip */}
          <div className="flex flex-wrap items-center gap-2 text-xs px-3 py-2 rounded-md border bg-card">
            <span className="font-semibold">{selectedIds.length} selected</span>
            <span className="text-muted-foreground">·</span>
            <span className="font-mono">{selectedSummary.totalKb} KB total</span>
            {selectedIds.length > 0 && Object.keys(checks).length > 0 && (
              <>
                <Badge variant="outline" className="border-emerald-300 text-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 dark:text-emerald-300 text-[11px]">
                  {selectedSummary.ok} OK
                </Badge>
                {selectedSummary.warning > 0 && (
                  <Badge variant="outline" className="border-amber-300 text-amber-700 bg-amber-50 dark:bg-amber-950/30 dark:text-amber-300 text-[11px]">
                    {selectedSummary.warning} Warning
                  </Badge>
                )}
                {selectedSummary.blocked > 0 && (
                  <Badge variant="outline" className="border-red-300 text-red-700 bg-red-50 dark:bg-red-950/30 dark:text-red-300 text-[11px]">
                    {selectedSummary.blocked} Blocked
                  </Badge>
                )}
              </>
            )}
            {(sendMode === "combined" || actionMode === "combine") && selectedSummary.totalKb > 102 && (
              <span className="text-amber-700 dark:text-amber-400 font-medium">
                (Over Gmail&apos;s 102 KB clip limit — use Separate emails to inspect unclipped)
              </span>
            )}
          </div>

          {/* Template checklist */}
          <div className="border rounded-lg divide-y max-h-[300px] overflow-y-auto">
            {filteredTemplates.length === 0 ? (
              <div className="p-6 text-center text-xs text-muted-foreground">No templates match your search.</div>
            ) : (
              filteredTemplates.map((t) => {
                const checked = selectedIds.includes(t.id);
                const info = checks[t.id];
                const sendRes = sendResultById[t.id];
                const hasDetails = Boolean(info?.problems.length || info?.warnings.length || sendRes?.error);
                const isExpanded = expandedId === t.id;
                return (
                  <div key={t.id} className={cn("px-3 py-2.5 text-xs", checked && "bg-primary/5")}>
                    <div className="flex items-center gap-3">
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggleId(t.id)}
                        id={`tpl-chk-${t.id}`}
                      />
                      <label htmlFor={`tpl-chk-${t.id}`} className="flex-1 min-w-0 cursor-pointer">
                        <div className="font-semibold text-foreground truncate">{t.name}</div>
                        <div className="text-[11px] text-muted-foreground truncate">
                          {t.subject || "No subject"}
                          {info && (
                            <span className="ml-2 font-mono">
                              · {info.trackedSizeKb} KB · {info.linkCount} links{info.hasUnsubscribe ? " · unsub OK" : " · no unsub"}
                            </span>
                          )}
                        </div>
                      </label>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {sendRes ? (
                          sendRes.status === "sent" ? (
                            <Badge className="bg-emerald-600 text-white text-[10px] gap-1">
                              <CheckCircle2 className="size-3" /> Sent
                            </Badge>
                          ) : sendRes.status === "blocked" ? (
                            <Badge variant="destructive" className="text-[10px] gap-1">
                              <XCircle className="size-3" /> Blocked
                            </Badge>
                          ) : (
                            <Badge variant="destructive" className="text-[10px] gap-1">
                              <XCircle className="size-3" /> Failed
                            </Badge>
                          )
                        ) : info ? (
                          info.status === "ok" ? (
                            <Badge variant="outline" className="border-emerald-300 text-emerald-700 bg-emerald-50 dark:bg-emerald-950/30 dark:text-emerald-300 text-[10px] gap-1">
                              <CheckCircle2 className="size-3" /> OK
                            </Badge>
                          ) : info.status === "warning" ? (
                            <Badge variant="outline" className="border-amber-300 text-amber-700 bg-amber-50 dark:bg-amber-950/30 dark:text-amber-300 text-[10px] gap-1">
                              <AlertTriangle className="size-3" /> Warn
                            </Badge>
                          ) : (
                            <Badge variant="destructive" className="text-[10px] gap-1">
                              <XCircle className="size-3" /> Blocked
                            </Badge>
                          )
                        ) : checkMutation.isPending ? (
                          <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
                        ) : null}
                        {hasDetails && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5 text-[10px]"
                            onClick={() => setExpandedId(isExpanded ? null : t.id)}
                          >
                            {isExpanded ? "Hide" : "Details"}
                          </Button>
                        )}
                      </div>
                    </div>
                    {isExpanded && hasDetails && (
                      <div className="mt-2 ml-7 p-2.5 rounded bg-muted/60 space-y-1 text-[11px]">
                        {sendRes?.error && <div className="text-red-600 font-medium">Send error: {sendRes.error}</div>}
                        {info?.problems.map((p, idx) => (
                          <div key={`p-${idx}`} className="text-red-600">• Blocked: {p}</div>
                        ))}
                        {info?.warnings.map((w, idx) => (
                          <div key={`w-${idx}`} className="text-amber-700 dark:text-amber-400">• Warning: {w}</div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {sendResults && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 dark:border-emerald-800 px-3.5 py-2.5 text-xs flex items-center gap-2">
              <CheckCircle2 className="size-4 text-emerald-600 shrink-0" />
              <span>
                Sent <strong>{sendResults.emailsSent}</strong> test email(s) in{" "}
                <strong>{sendResults.mode === "combined" ? "combined 1-email" : "separate per-template"}</strong> mode. Check your inbox (and Spam/Promotions tab) to verify every template before launching your campaign.
              </span>
            </div>
          )}
        </div>

        <DialogFooter className="border-t pt-3 shrink-0 flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button
            type="button"
            disabled={
              actionMode === "combine"
                ? combineMutation.isPending || selectedIds.length < 2
                : sendBatchMutation.isPending || selectedIds.length === 0 || !testEmail.trim()
            }
            onClick={handlePrimaryAction}
            className={actionMode === "combine" ? "bg-emerald-600 hover:bg-emerald-700 text-white" : "bg-amber-600 hover:bg-amber-700 text-white"}
          >
            {actionMode === "combine" ? (
              combineMutation.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin mr-1.5" />
                  Combining...
                </>
              ) : (
                <>
                  <Layers className="size-4 mr-1.5" />
                  Combine {selectedIds.length} Templates
                </>
              )
            ) : sendBatchMutation.isPending ? (
              <>
                <Loader2 className="size-4 animate-spin mr-1.5" />
                Sending Test...
              </>
            ) : (
              <>
                <Send className="size-4 mr-1.5" />
                {sendMode === "combined"
                  ? `Send 1 Combined Email (${selectedIds.length})`
                  : `Send ${selectedIds.length} Test Email${selectedIds.length === 1 ? "" : "s"}`}
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
