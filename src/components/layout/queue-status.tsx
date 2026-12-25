import React from 'react';
import { usePOS } from '@/context/pos-context';
import { Button } from '@/components/ui/button';
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Badge } from '@/components/ui/badge';
import { Cloud, RefreshCw, UploadCloud, AlertTriangle, CheckCircle2, XCircle, Trash2, RotateCcw } from 'lucide-react';
import { cn } from '@/lib/utils';

const MAX_VISIBLE_QUEUE_ROWS = 60;

export default function QueueStatus() {
    const {
        queuedActions,
        isQueueProcessing,
        clearFailedActions,
        retryFailedActions,
        processQueue,
        removeFromQueue,
        queueSyncProgress,
        isOnline: isRealOnline,
    } = usePOS();
    const [nowMs, setNowMs] = React.useState(() => Date.now());

    // Tick countdown while waiting on exponential backoff retry
    React.useEffect(() => {
        if (!queueSyncProgress?.nextRetryAt) return;
        setNowMs(Date.now());
        const id = setInterval(() => setNowMs(Date.now()), 1000);
        return () => clearInterval(id);
    }, [queueSyncProgress?.nextRetryAt]);

    const pendingCount = queuedActions.filter(a => a.status === 'pending' || a.status === 'processing').length;
    const failedCount = queuedActions.filter(a => a.status === 'failed').length;
    const totalCount = queuedActions.length;

    if (totalCount === 0) return null;

    const retrySecondsLeft = queueSyncProgress?.nextRetryAt
        ? Math.max(1, Math.ceil((queueSyncProgress.nextRetryAt - nowMs) / 1000))
        : null;

    const showProgressBar = isQueueProcessing && queueSyncProgress.total > 0;
    const progressPct = showProgressBar
        ? Math.min(100, Math.round((queueSyncProgress.synced / Math.max(1, queueSyncProgress.total)) * 100))
        : 0;

    let triggerIcon = <UploadCloud className="h-4 w-4" />;
    let triggerColor = "text-muted-foreground";
    let badgeVariant: "default" | "destructive" | "secondary" | "outline" = "secondary";

    if (failedCount > 0 && pendingCount === 0) {
        triggerIcon = <AlertTriangle className="h-4 w-4" />;
        triggerColor = "text-destructive";
        badgeVariant = "destructive";
    } else if (isQueueProcessing && isRealOnline) {
        triggerIcon = <RefreshCw className="h-4 w-4 animate-spin" />;
        triggerColor = "text-primary";
        badgeVariant = "default";
    } else if (pendingCount > 0 || !isRealOnline) {
        triggerIcon = <Cloud className="h-4 w-4" />;
        triggerColor = "text-orange-500";
    }

    const visibleActions = queuedActions.slice(0, MAX_VISIBLE_QUEUE_ROWS);
    const hiddenCount = Math.max(0, queuedActions.length - visibleActions.length);

    return (
        <Popover>
            <PopoverTrigger asChild>
                <Button variant="ghost" size="icon" className="relative group hover:bg-orange-500 hover:text-white transition-all duration-300" title={`${totalCount} item(s) waiting to sync`}>
                    <span className={cn(triggerColor, "group-hover:text-white transition-colors duration-300")}>{triggerIcon}</span>
                    {totalCount > 0 && (
                        <Badge variant={badgeVariant} className="absolute -top-1 -right-1 px-1 min-w-[1.25rem] h-5 flex items-center justify-center pointer-events-none group-hover:bg-white group-hover:text-orange-500 transition-colors duration-300 tabular-nums">
                            {totalCount}
                        </Badge>
                    )}
                </Button>
            </PopoverTrigger>
            <PopoverContent className="w-88 p-0" align="end">
                <div className="p-3.5 border-b space-y-2">
                    <div className="flex items-center justify-between gap-2">
                        <div>
                            <h4 className="font-semibold text-sm leading-tight">Cloud Sync Queue</h4>
                            <p className="text-[11px] text-muted-foreground mt-0.5">
                                {!isRealOnline
                                    ? `Offline · ${pendingCount} saved safely on this device`
                                    : isQueueProcessing
                                        ? `Uploading… ${queueSyncProgress.synced}/${queueSyncProgress.total || pendingCount} done (${pendingCount} left)`
                                        : retrySecondsLeft
                                            ? `Retrying automatically in ${retrySecondsLeft}s…`
                                            : failedCount > 0 && pendingCount === 0
                                                ? `${failedCount} item(s) need attention`
                                                : `${pendingCount} item(s) ready to upload`}
                            </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                            {failedCount > 0 && (
                                <Button
                                    variant="outline"
                                    size="sm"
                                    onClick={() => retryFailedActions()}
                                    disabled={isQueueProcessing || !isRealOnline}
                                    className="h-7 px-2 text-xs gap-1"
                                    title="Retry failed items"
                                >
                                    <RotateCcw className="h-3 w-3" />
                                    Retry
                                </Button>
                            )}
                            {!isQueueProcessing && isRealOnline && pendingCount > 0 && (
                                <Button
                                    variant="default"
                                    size="sm"
                                    className="h-7 px-2.5 text-xs gap-1"
                                    onClick={() => processQueue({ manual: true })}
                                    title="Sync Now"
                                >
                                    <RefreshCw className="h-3 w-3" />
                                    Sync Now
                                </Button>
                            )}
                        </div>
                    </div>

                    {showProgressBar && (
                        <div className="space-y-1">
                            <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                                <div
                                    className="h-full bg-primary transition-all duration-300"
                                    style={{ width: `${Math.max(4, progressPct)}%` }}
                                />
                            </div>
                        </div>
                    )}

                    {queueSyncProgress?.lastError && !isQueueProcessing && (
                        <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 rounded-md px-2 py-1.5 leading-snug">
                            {queueSyncProgress.lastError}
                        </div>
                    )}

                    {failedCount > 0 && (
                        <div className="flex items-center justify-between pt-0.5">
                            <span className="text-[11px] text-destructive font-medium">
                                {failedCount} quarantined item(s) did not block other uploads.
                            </span>
                            <Button
                                variant="ghost"
                                size="sm"
                                onClick={clearFailedActions}
                                className="h-6 px-2 text-[11px] text-destructive hover:text-destructive"
                            >
                                Clear Failed
                            </Button>
                        </div>
                    )}
                </div>

                <ScrollArea className="h-[300px]">
                    {queuedActions.length === 0 ? (
                        <div className="flex flex-col items-center justify-center h-full p-4 text-muted-foreground">
                            <CheckCircle2 className="h-8 w-8 mb-2 text-green-500" />
                            <p className="text-sm">All caught up!</p>
                        </div>
                    ) : (
                        <div className="divide-y">
                            {visibleActions.map((action) => (
                                <div key={action.id} className="p-3 flex items-start gap-2.5">
                                    <div className="mt-0.5 shrink-0">
                                        {action.status === 'pending' && <Cloud className="h-4 w-4 text-muted-foreground" />}
                                        {action.status === 'processing' && <RefreshCw className="h-4 w-4 animate-spin text-primary" />}
                                        {action.status === 'failed' && <XCircle className="h-4 w-4 text-destructive" />}
                                        {action.status === 'completed' && <CheckCircle2 className="h-4 w-4 text-green-500" />}
                                    </div>
                                    <div className="flex-1 min-w-0 space-y-1">
                                        <p className="text-xs font-medium leading-snug truncate">{action.description || 'Queued Action'}</p>
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            <Badge variant="outline" className="text-[10px] px-1 py-0 h-auto uppercase tracking-wider">{action.type.replace(/-/g, ' ')}</Badge>
                                            <span className="text-[11px] text-muted-foreground capitalize">{action.status}</span>
                                        </div>
                                        {action.errorMessage && (
                                            <p className="text-[11px] text-destructive mt-1 bg-destructive/10 p-1.5 rounded leading-snug break-words">
                                                {action.errorMessage}
                                            </p>
                                        )}
                                    </div>
                                    {action.status !== 'processing' && (
                                        <Button
                                            variant="ghost"
                                            size="icon"
                                            className="h-6 w-6 shrink-0 text-muted-foreground hover:text-destructive"
                                            onClick={() => removeFromQueue(action.id)}
                                            title="Remove from queue"
                                        >
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </Button>
                                    )}
                                </div>
                            ))}
                            {hiddenCount > 0 && (
                                <div className="p-3 text-center text-xs text-muted-foreground bg-muted/30">
                                    + {hiddenCount} more queued item{hiddenCount === 1 ? '' : 's'} waiting in line…
                                </div>
                            )}
                        </div>
                    )}
                </ScrollArea>
            </PopoverContent>
        </Popover>
    );
}
