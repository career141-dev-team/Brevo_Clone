import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Loader2,
  PauseCircle,
  PlayCircle,
  RefreshCw,
} from "lucide-react";
import { api, type LiveCampaignItem } from "@/lib/api.ts";
import { Badge } from "@/components/ui/badge.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Card, CardContent } from "@/components/ui/card.tsx";
import { Progress } from "@/components/ui/progress.tsx";
import { cn } from "@/lib/utils.ts";
import { PauseDialog, about, useResume, when } from "@/pages/campaigns/_components/send-controls.tsx";

const fmt = (v: number) => v.toLocaleString();

/**
 * Real-time multi-campaign command board shared by /campaigns and /analytics.
 * Lets operators run 6+ sector campaigns at once and monitor every single one live:
 * exact sent / waiting / failed / skipped, shared speed, ETA, quota pauses, and errors.
 */
export default function LiveCampaignMonitor() {
  const navigate = useNavigate();
  const resume = useResume();
  const [pauseTarget, setPauseTarget] = useState<{ id: number; name: string } | null>(null);

  const { data, isFetching, dataUpdatedAt, refetch } = useQuery({
    queryKey: ["campaigns-live-monitor"],
    queryFn: () => api.campaigns.liveMonitor(),
    refetchInterval: (q) => {
      const s = q.state.data?.summary;
      if (!s) return 10_000;
      return s.activeSending > 0 || s.scheduled > 0 ? 4_000 : s.paused > 0 ? 15_000 : 30_000;
    },
    refetchIntervalInBackground: false,
  });

  if (!data) return null;
  const { summary, campaigns } = data;
  const hasActive = summary.activeSending > 0 || summary.paused > 0 || summary.scheduled > 0;
  // Hide completely when nothing is running, paused, scheduled, or finished today.
  if (!hasActive && campaigns.length === 0) return null;

  const lastChecked = dataUpdatedAt ? new Date(dataUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "";

  return (
    <Card className={cn(
      "border shadow-sm overflow-hidden",
      summary.reputationAlert
        ? "border-red-300 dark:border-red-900"
        : summary.activeSending > 0
        ? "border-emerald-300/80 dark:border-emerald-800/80"
        : summary.paused > 0
        ? "border-amber-300/80 dark:border-amber-800/80"
        : "border-border"
    )}>
      <CardContent className="p-0">
        {/* Header Bar */}
        <div className="px-4 py-3 bg-muted/40 border-b flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {summary.activeSending > 0 ? (
              <span className="relative flex size-2.5 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full size-2.5 bg-emerald-500" />
              </span>
            ) : (
              <Activity className="size-4 text-muted-foreground shrink-0" />
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-sm">Live Send Monitor</span>
                {summary.activeSending > 0 && (
                  <Badge className="bg-emerald-600 text-white text-[10px] px-1.5 py-0">
                    {summary.activeSending} sending
                  </Badge>
                )}
                {summary.paused > 0 && (
                  <Badge variant="secondary" className="bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300 text-[10px] px-1.5 py-0">
                    {summary.paused} paused
                  </Badge>
                )}
                {summary.scheduled > 0 && (
                  <Badge variant="secondary" className="bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300 text-[10px] px-1.5 py-0">
                    {summary.scheduled} scheduled
                  </Badge>
                )}
                {summary.finishedToday > 0 && (
                  <Badge variant="outline" className="text-[10px] px-1.5 py-0">
                    {summary.finishedToday} done (24h)
                  </Badge>
                )}
              </div>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                {summary.effectiveRoomToday !== null
                  ? `${fmt(summary.effectiveRoomToday)} left today`
                  : "Unlimited today"}
                {summary.monthlyLeft !== null ? ` · ${fmt(summary.monthlyLeft)} left this month` : ""}
                {` · ${summary.ratePerSecond}/s shared speed`}
                {lastChecked ? ` · Updated ${lastChecked}` : ""}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:flex items-center gap-3 text-xs">
              <span><strong className="text-emerald-600 dark:text-emerald-400">{fmt(summary.totalSentLive)}</strong> sent</span>
              <span><strong className="text-blue-600 dark:text-blue-400">{fmt(summary.totalQueuedLive)}</strong> waiting</span>
              {summary.totalFailedLive > 0 && (
                <span><strong className="text-red-600 dark:text-red-400">{fmt(summary.totalFailedLive)}</strong> failed</span>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={() => refetch()}
              title="Refresh live counts"
            >
              <RefreshCw className={cn("size-3.5", isFetching && "animate-spin")} />
            </Button>
          </div>
        </div>

        {/* Reputation Safety Alert */}
        {summary.reputationAlert && (
          <div className="px-4 py-2.5 bg-red-50 dark:bg-red-950/40 border-b border-red-200 dark:border-red-900 flex items-start gap-2 text-xs text-red-800 dark:text-red-200">
            <AlertTriangle className="size-4 shrink-0 mt-0.5" />
            <span><strong>Safety Brake Active:</strong> {summary.reputationAlert}</span>
          </div>
        )}

        {/* Per-campaign Live Rows */}
        <div className="divide-y divide-border/60">
          {campaigns.map((c) => (
            <MonitorRow
              key={c.id}
              item={c}
              dataUpdatedAt={dataUpdatedAt}
              resuming={resume.isPending && resume.variables === c.id}
              onPause={() => setPauseTarget({ id: c.id, name: c.name })}
              onResume={() => resume.mutate(c.id)}
              onProgress={() => navigate(`/campaigns/${c.id}/progress`)}
              onAnalytics={() => navigate(`/analytics/${c.id}`)}
            />
          ))}
        </div>
      </CardContent>

      <PauseDialog target={pauseTarget} onClose={() => setPauseTarget(null)} />
    </Card>
  );
}

function MonitorRow({
  item,
  dataUpdatedAt,
  resuming,
  onPause,
  onResume,
  onProgress,
  onAnalytics,
}: {
  item: LiveCampaignItem;
  dataUpdatedAt: number;
  resuming: boolean;
  onPause: () => void;
  onResume: () => void;
  onProgress: () => void;
  onAnalytics: () => void;
}) {
  const statusBadge = () => {
    if (item.status === "sending") {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
          <Loader2 className="size-3 animate-spin" /> Sending
        </span>
      );
    }
    if (item.status === "paused") {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
          <PauseCircle className="size-3" /> Paused
        </span>
      );
    }
    if (item.status === "scheduled") {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 dark:text-blue-400">
          <Clock className="size-3" /> Scheduled
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
        <CheckCircle2 className="size-3" /> Done
      </span>
    );
  };

  const etaText = () => {
    if (item.status === "sending") {
      if (item.waiting) {
        const until = new Date(dataUpdatedAt + item.waiting.inSeconds * 1000);
        return `Waiting (${item.waiting.reason === "aws_quota" ? "AWS daily limit" : "daily limit"}) · checks ${when(until)}`;
      }
      if (item.timing?.pausesAtMonthlyLimit) return "Pauses at monthly cap";
      if (item.timing?.finishInSeconds != null) {
        return `${item.timing.rate}/s · ${about(item.timing.finishInSeconds)} left`;
      }
      return "Starting…";
    }
    if (item.status === "scheduled" && item.scheduledAt) return `Starts ${when(new Date(item.scheduledAt))}`;
    if (item.status === "sent" && item.sentAt) return `Finished ${when(new Date(item.sentAt))}`;
    if (item.status === "paused") return item.pauseReason || "Paused";
    return "";
  };

  return (
    <div className="px-4 py-3 space-y-2 hover:bg-muted/20 transition-colors">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2.5 flex-wrap">
          {statusBadge()}
          <button
            type="button"
            onClick={item.status === "sent" ? onAnalytics : onProgress}
            className="font-semibold text-sm hover:text-primary transition-colors truncate max-w-[300px] cursor-pointer text-left"
          >
            {item.name}
          </button>
          <span className="text-xs text-muted-foreground">
            <strong>{fmt(item.sent)}</strong> / {fmt(item.total)} ({item.pct}%)
            {item.queued > 0 && ` · ${fmt(item.queued)} waiting`}
            {item.failed > 0 && <span className="text-red-600 dark:text-red-400"> · {fmt(item.failed)} failed</span>}
            {item.skipped > 0 && ` · ${fmt(item.skipped)} skipped`}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <span className="hidden md:inline text-[11px] text-muted-foreground mr-1 max-w-[260px] truncate" title={etaText()}>
            {etaText()}
          </span>
          {item.status === "sending" && (
            <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs gap-1" onClick={onPause}>
              <PauseCircle className="size-3" /> Pause
            </Button>
          )}
          {item.status === "paused" && item.queued > 0 && (
            <Button type="button" variant="outline" size="sm" className="h-7 px-2 text-xs gap-1" disabled={resuming} onClick={onResume}>
              {resuming ? <Loader2 className="size-3 animate-spin" /> : <PlayCircle className="size-3" />} Resume
            </Button>
          )}
          <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={onProgress}>
            Progress
          </Button>
          <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-xs gap-1" onClick={onAnalytics}>
            <BarChart3 className="size-3" /> Stats
          </Button>
        </div>
      </div>

      <Progress value={item.pct} className="h-1.5" />

      {/* Show mobile ETA or any concrete error/pause line directly under the bar so nothing is hidden */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <span className="md:hidden text-muted-foreground">{etaText()}</span>
        {item.lastError && item.failed > 0 && (
          <span className="text-red-600 dark:text-red-400 truncate max-w-full" title={item.lastError}>
            Last error: {item.lastError}
          </span>
        )}
        {item.status === "paused" && item.pauseReason && (
          <span className="text-amber-700 dark:text-amber-300 truncate max-w-full">
            {item.pauseReason}
          </span>
        )}
      </div>
    </div>
  );
}
