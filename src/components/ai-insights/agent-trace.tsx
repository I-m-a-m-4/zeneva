'use client';

import * as React from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ChevronDown,
  ChevronRight,
  Check,
  Loader2,
  AlertCircle,
  DollarSign,
  Package,
  Users,
  ShieldCheck,
  Sparkles,
  Compass,
  Activity,
  CornerDownRight,
  Brain,
  PenLine,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  extractTraceSteps,
  formatDurationMs,
  type AgentTraceStep,
  type StepTimingRecord,
  type TraceCategory,
} from './agent-trace-utils';

function CategoryIcon({ category, className }: { category: TraceCategory; className?: string }) {
  const cls = cn('w-3 h-3 shrink-0', className);
  switch (category) {
    case 'sales':
      return <DollarSign className={cls} />;
    case 'inventory':
      return <Package className={cls} />;
    case 'customer':
      return <Users className={cls} />;
    case 'audit':
      return <ShieldCheck className={cls} />;
    case 'proposal':
      return <Sparkles className={cls} />;
    case 'navigation':
      return <Compass className={cls} />;
    default:
      return <Activity className={cls} />;
  }
}

function getInitialPlanLine(prompt?: string): string {
  if (!prompt || !prompt.trim()) return 'Reviewing your request and live store data';
  const lower = prompt.toLowerCase();
  if (/sale|sold|revenue|profit|expense|invoice|receipt|margin|taking/.test(lower)) {
    return 'Selecting sales & financial records to inspect';
  }
  if (/stock|inventory|product|restock|reorder|low|expir|cost|price|sku/.test(lower)) {
    return 'Selecting inventory & pricing tools to check';
  }
  if (/customer|client|owe|debt|unpaid|loyalty|vip/.test(lower)) {
    return 'Selecting customer ledger & credit tools';
  }
  if (/staff|cashier|branch|audit|loss|theft|void|rating|score/.test(lower)) {
    return 'Selecting store audit & performance tools';
  }
  return 'Planning which store records to inspect';
}

export interface AgentTraceProps {
  /** Raw AI SDK v7 `message.parts` array (may be empty while waiting for first chunk). */
  parts?: readonly any[];
  /** True while this assistant turn is actively streaming/executing. */
  isStreaming?: boolean;
  /** True when rendered in the initial pending bubble before the assistant message exists. */
  isInitialPending?: boolean;
  /** True once final prose text has started arriving for this message. */
  hasResponseText?: boolean;
  /** Total turn duration in seconds (recorded by parent chat state). */
  durationSeconds?: number;
  /** Latest user prompt (used to make the initial planning step contextual). */
  lastUserPrompt?: string;
  /** Currency symbol for formatting tool output summaries (default: ₦). */
  currencySymbol?: string;
  /** Tighter spacing for the floating Zen AI widget modal. */
  compact?: boolean;
  className?: string;
}

/**
 * Antigravity-style live & collapsible Agent Trace for Zen AI.
 *
 * Shows merchants every step Zen AI takes in real time — planning, querying
 * live store tools with clean sanitized parameters, concise 1-line findings,
 * per-step timings, and response synthesis — then collapses neatly into an
 * inspectable summary bar once the reply completes.
 */
export function AgentTrace({
  parts,
  isStreaming = false,
  isInitialPending = false,
  hasResponseText = false,
  durationSeconds,
  lastUserPrompt,
  currencySymbol = '₦',
  compact = false,
  className,
}: AgentTraceProps) {
  // Client-side per-step elapsed timer map keyed by toolCallId
  const timingsRef = React.useRef<Map<string, StepTimingRecord>>(new Map());
  const traceStartRef = React.useRef<number | null>(isStreaming || isInitialPending ? Date.now() : null);
  const [liveElapsedMs, setLiveElapsedMs] = React.useState<number>(0);

  // Track whether user manually toggled open/closed so auto-collapse respects their choice
  const userToggledRef = React.useRef(false);
  const [expanded, setExpanded] = React.useState<boolean>(isStreaming || isInitialPending);

  // Extract raw tool parts and update per-step timestamps synchronously during render/effect
  const rawSteps = React.useMemo(
    () => extractTraceSteps(parts, timingsRef.current, currencySymbol),
    [parts, currencySymbol],
  );

  // Record start/finish timestamps as each tool step transitions
  React.useEffect(() => {
    const now = Date.now();
    if ((isStreaming || isInitialPending) && traceStartRef.current == null) {
      traceStartRef.current = now;
    }
    for (const step of rawSteps) {
      const existing = timingsRef.current.get(step.id);
      if (!existing) {
        timingsRef.current.set(step.id, {
          startedAt: now,
          finishedAt: step.status === 'running' ? undefined : now,
        });
      } else if (existing.finishedAt == null && step.status !== 'running') {
        existing.finishedAt = now;
      }
    }
  }, [rawSteps, isStreaming, isInitialPending]);

  // Live elapsed clock while active
  React.useEffect(() => {
    if (!isStreaming && !isInitialPending) return;
    if (traceStartRef.current == null) traceStartRef.current = Date.now();
    const tick = () => {
      if (traceStartRef.current != null) {
        setLiveElapsedMs(Date.now() - traceStartRef.current);
      }
    };
    tick();
    const id = window.setInterval(tick, 120);
    return () => window.clearInterval(id);
  }, [isStreaming, isInitialPending]);

  // Auto-expand while actively running; auto-collapse cleanly when finished
  // (unless the user explicitly clicked the toggle)
  React.useEffect(() => {
    if (userToggledRef.current) return;
    if (isStreaming || isInitialPending) {
      setExpanded(true);
    } else {
      setExpanded(false);
    }
  }, [isStreaming, isInitialPending]);

  // Re-evaluate steps with updated timings
  const steps: AgentTraceStep[] = React.useMemo(
    () => extractTraceSteps(parts, timingsRef.current, currencySymbol),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [parts, currencySymbol, liveElapsedMs, isStreaming],
  );

  const isActive = isStreaming || isInitialPending;
  const hasRunningStep = steps.some((s) => s.status === 'running');
  const hasErrorStep = steps.some((s) => s.status === 'error');
  const activeStep = [...steps].reverse().find((s) => s.status === 'running');
  const completedCount = steps.filter((s) => s.status === 'done').length;

  // Don't render an empty trace box for completed messages that called zero tools
  if (!isActive && steps.length === 0) {
    return null;
  }

  // Compute display elapsed time
  const totalElapsedLabel = React.useMemo(() => {
    if (isActive && liveElapsedMs > 0) return formatDurationMs(liveElapsedMs);
    if (typeof durationSeconds === 'number' && durationSeconds > 0) {
      return formatDurationMs(durationSeconds * 1000);
    }
    const sumMs = steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
    return sumMs > 0 ? formatDurationMs(sumMs) : undefined;
  }, [isActive, liveElapsedMs, durationSeconds, steps]);

  // Build crisp header title
  const headerTitle = React.useMemo(() => {
    if (isActive) {
      if (activeStep) return `${activeStep.runningLabel}…`;
      if (steps.length > 0 && hasResponseText) return 'Synthesizing answer…';
      if (steps.length > 0) return 'Analyzing findings…';
      return 'Thinking…';
    }
    if (hasErrorStep) {
      return `Ran ${steps.length} step${steps.length === 1 ? '' : 's'} (with 1 issue)`;
    }
    return `Thought & ran ${steps.length} step${steps.length === 1 ? '' : 's'}`;
  }, [isActive, activeStep, steps.length, hasResponseText, hasErrorStep]);

  const handleToggle = () => {
    userToggledRef.current = true;
    setExpanded((prev) => !prev);
  };

  return (
    <div
      className={cn(
        'w-full rounded-xl border transition-all duration-200 overflow-hidden',
        isActive
          ? 'border-orange-500/35 bg-orange-50/40 dark:bg-orange-950/15 shadow-xs'
          : hasErrorStep
            ? 'border-amber-500/30 bg-amber-50/30 dark:bg-amber-950/10'
            : 'border-border/70 bg-muted/25 dark:bg-muted/15',
        compact ? 'max-w-full' : 'max-w-2xl',
        className,
      )}
    >
      {/* ── Clickable Trace Header Bar ── */}
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={expanded}
        className={cn(
          'w-full flex items-center justify-between gap-2 text-left transition-colors',
          'hover:bg-muted/40 focus:outline-none focus-visible:ring-1 focus-visible:ring-orange-500/50',
          compact ? 'px-2.5 py-1.5' : 'px-3.5 py-2',
        )}
      >
        <div className="flex items-center gap-2 min-w-0">
          {/* Status Indicator */}
          {isActive ? (
            <span className="relative flex h-4 w-4 items-center justify-center shrink-0">
              <span className="absolute inline-flex h-full w-full rounded-full bg-orange-400/35 animate-ping" />
              <Loader2 className="relative h-3.5 w-3.5 text-orange-600 dark:text-orange-400 animate-spin" />
            </span>
          ) : hasErrorStep ? (
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 shrink-0">
              <AlertCircle className="h-3 w-3" />
            </span>
          ) : (
            <span className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 shrink-0">
              <Check className="h-2.5 w-2.5 stroke-[2.75]" />
            </span>
          )}

          {/* Headline */}
          <span
            className={cn(
              'font-medium truncate',
              compact ? 'text-[11px]' : 'text-xs',
              isActive ? 'text-foreground' : 'text-muted-foreground',
            )}
          >
            {headerTitle}
          </span>

          {/* Live progress badge when multiple steps exist */}
          {steps.length > 0 && isActive && (
            <span className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md bg-orange-500/10 text-orange-700 dark:text-orange-300 text-[10px] font-mono font-medium shrink-0">
              {completedCount}/{steps.length}
            </span>
          )}

          {/* Collapsed preview chips (shows what tools ran at a glance) */}
          {!expanded && !isActive && steps.length > 0 && !compact && (
            <span className="hidden md:inline-flex items-center gap-1 min-w-0 truncate">
              {steps.slice(0, 2).map((s) => (
                <span
                  key={s.id}
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-background/70 border border-border/50 text-[10px] text-muted-foreground truncate max-w-[150px]"
                >
                  <CategoryIcon category={s.category} className="w-2.5 h-2.5 text-muted-foreground/70" />
                  <span className="truncate">{s.doneLabel}</span>
                </span>
              ))}
              {steps.length > 2 && (
                <span className="text-[10px] text-muted-foreground/70 font-mono">+{steps.length - 2}</span>
              )}
            </span>
          )}
        </div>

        {/* Right: Elapsed Time + Chevron */}
        <div className="flex items-center gap-1.5 shrink-0 text-muted-foreground">
          {totalElapsedLabel && (
            <span className="font-mono text-[10px] tabular-nums text-muted-foreground/80">
              {totalElapsedLabel}
            </span>
          )}
          <span className="text-[10px] font-medium hidden sm:inline text-muted-foreground/70">
            {expanded ? 'Hide trace' : 'Trace'}
          </span>
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground/70" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/70" />
          )}
        </div>
      </button>

      {/* ── Expandable Antigravity Step Timeline ── */}
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="trace-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="overflow-hidden border-t border-border/50"
          >
            <div className={cn('relative', compact ? 'px-2.5 py-2 space-y-2' : 'px-3.5 py-2.5 space-y-2.5')}>
              {/* Step 0: Initial Understanding / Planning Node */}
              <div className="relative flex items-start gap-2.5">
                {/* Vertical connector rail to subsequent steps */}
                {(steps.length > 0 || hasResponseText) && (
                  <span
                    aria-hidden
                    className="absolute left-[7px] top-4 bottom-[-12px] w-px bg-border/70"
                  />
                )}
                <span
                  className={cn(
                    'relative z-10 mt-0.5 flex h-4 w-4 items-center justify-center rounded-full border shrink-0',
                    steps.length === 0 && isActive
                      ? 'border-orange-500/50 bg-orange-500/10 text-orange-600 dark:text-orange-400'
                      : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
                  )}
                >
                  {steps.length === 0 && isActive ? (
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  ) : (
                    <Brain className="h-2.5 w-2.5" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className={cn('font-medium text-foreground/85', compact ? 'text-[11px]' : 'text-xs')}>
                      {steps.length === 0 && isActive
                        ? `${getInitialPlanLine(lastUserPrompt)}…`
                        : 'Analyzed request & selected store tools'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Tool Execution Steps */}
              {steps.map((step, idx) => {
                const isLastTool = idx === steps.length - 1;
                const showSynthesisNode = !hasRunningStep && (hasResponseText || !isActive);
                const drawConnectorBelow = !isLastTool || showSynthesisNode;
                const liveStepMs =
                  step.status === 'running'
                    ? (() => {
                        const rec = timingsRef.current.get(step.id);
                        return rec ? Date.now() - rec.startedAt : undefined;
                      })()
                    : step.durationMs;
                const stepTimeLabel = formatDurationMs(liveStepMs);

                return (
                  <motion.div
                    key={step.id}
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.15 }}
                    className="relative flex items-start gap-2.5"
                  >
                    {drawConnectorBelow && (
                      <span
                        aria-hidden
                        className="absolute left-[7px] top-4 bottom-[-12px] w-px bg-border/70"
                      />
                    )}

                    {/* Timeline Node Dot */}
                    <span
                      className={cn(
                        'relative z-10 mt-0.5 flex h-4 w-4 items-center justify-center rounded-full border shrink-0',
                        step.status === 'running'
                          ? 'border-orange-500/60 bg-orange-500/15 text-orange-600 dark:text-orange-400'
                          : step.status === 'error'
                            ? 'border-red-500/50 bg-red-500/15 text-red-600 dark:text-red-400'
                            : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
                      )}
                    >
                      {step.status === 'running' ? (
                        <Loader2 className="h-2.5 w-2.5 animate-spin" />
                      ) : step.status === 'error' ? (
                        <AlertCircle className="h-2.5 w-2.5" />
                      ) : (
                        <Check className="h-2.5 w-2.5 stroke-[2.75]" />
                      )}
                    </span>

                    {/* Step Content */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <CategoryIcon
                            category={step.category}
                            className={cn(
                              step.category === 'proposal'
                                ? 'text-orange-500'
                                : 'text-muted-foreground/80',
                            )}
                          />
                          <span
                            className={cn(
                              'font-medium truncate',
                              compact ? 'text-[11px]' : 'text-xs',
                              step.status === 'running' ? 'text-foreground' : 'text-foreground/90',
                            )}
                          >
                            {step.status === 'running' ? `${step.runningLabel}…` : step.doneLabel}
                          </span>
                        </div>

                        {stepTimeLabel && (
                          <span className="font-mono text-[10px] tabular-nums text-muted-foreground/70 shrink-0">
                            {stepTimeLabel}
                          </span>
                        )}
                      </div>

                      {/* Clean Sanitized Parameter Pills */}
                      {step.params.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          {step.params.map((p) => (
                            <span
                              key={`${step.id}-${p.key}`}
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-background/80 border border-border/60 text-[10px] text-muted-foreground font-mono"
                            >
                              <span className="text-muted-foreground/70">{p.key}:</span>
                              <span className="text-foreground/85">{p.value}</span>
                            </span>
                          ))}
                        </div>
                      )}

                      {/* Concise 1-line Finding or Error */}
                      {step.status === 'done' && step.summary && (
                        <div className="flex items-start gap-1 text-[11px] text-muted-foreground leading-snug">
                          <CornerDownRight className="w-3 h-3 mt-0.5 shrink-0 text-muted-foreground/50" />
                          <span className="break-words">{step.summary}</span>
                        </div>
                      )}

                      {step.status === 'error' && step.error && (
                        <div className="flex items-start gap-1 text-[11px] text-red-600 dark:text-red-400 leading-snug">
                          <CornerDownRight className="w-3 h-3 mt-0.5 shrink-0 text-red-500/60" />
                          <span className="break-words">{step.error}</span>
                        </div>
                      )}
                    </div>
                  </motion.div>
                );
              })}

              {/* Final Synthesis Step (once tools finish) */}
              {steps.length > 0 && !hasRunningStep && (hasResponseText || !isActive) && (
                <div className="relative flex items-start gap-2.5">
                  <span
                    className={cn(
                      'relative z-10 mt-0.5 flex h-4 w-4 items-center justify-center rounded-full border shrink-0',
                      isActive
                        ? 'border-orange-500/50 bg-orange-500/10 text-orange-600 dark:text-orange-400'
                        : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
                    )}
                  >
                    {isActive ? (
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    ) : (
                      <PenLine className="h-2.5 w-2.5" />
                    )}
                  </span>
                  <span className={cn('font-medium', compact ? 'text-[11px]' : 'text-xs', isActive ? 'text-foreground' : 'text-muted-foreground')}>
                    {isActive ? 'Synthesizing final answer…' : 'Synthesized answer from live data'}
                  </span>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

