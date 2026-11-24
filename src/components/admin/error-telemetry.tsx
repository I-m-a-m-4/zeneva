'use client';

import React, { useState, useMemo } from 'react';
import { 
  Bug, 
  AlertTriangle, 
  Search, 
  Filter, 
  CheckCircle2, 
  RefreshCw, 
  Laptop, 
  Smartphone, 
  Globe,
  Clock,
  Layers,
  ChevronRight,
  ShieldAlert,
  Copy
} from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { format } from 'date-fns';

export interface ErrorRecord {
  id: string;
  message: string;
  stack?: string;
  url: string;
  userAgent: string;
  userId?: string;
  businessId?: string;
  type: string;
  code?: string;
  details?: Record<string, any>;
  createdAt?: any;
}

export interface AggregatedError {
  signature: string;
  message: string;
  type: string;
  count: number;
  distinctUsers: Set<string>;
  distinctUrls: Set<string>;
  lastSeen: Date;
  firstSeen: Date;
  instances: ErrorRecord[];
  isNoise: boolean;
}

interface ErrorTelemetryProps {
  logs: ErrorRecord[];
  loading?: boolean;
  usersMap?: Record<string, { name: string; email: string }>;
  businessesMap?: Record<string, string>;
  onRefresh?: () => void;
}

export function ErrorTelemetry({ 
  logs, 
  loading = false, 
  usersMap = {}, 
  businessesMap = {},
  onRefresh 
}: ErrorTelemetryProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<string>('all');
  const [hideNoise, setHideNoise] = useState(true);
  const [selectedErrorGroup, setSelectedErrorGroup] = useState<AggregatedError | null>(null);
  const [inspectedInstance, setInspectedInstance] = useState<ErrorRecord | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyStack = (text: string, id: string) => {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Aggregate and group recurring errors across all logs
  const aggregatedGroups = useMemo(() => {
    if (!logs || logs.length === 0) return [];

    const map = new Map<string, AggregatedError>();

    for (const record of logs) {
      const msg = record.message || 'Unknown error';
      // Normalize signature to group slight variations (strip UUIDs, IDs, and numeric indices)
      const normalizedSig = msg
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<UUID>')
        .replace(/\b\d+\b/g, '<NUM>')
        .trim();

      const isNoise = /ResizeObserver loop completed|Fast Refresh|ERR_NETWORK_CHANGED|ERR_INTERNET_DISCONNECTED/i.test(msg);

      let recordDate = new Date();
      if (record.createdAt) {
        recordDate = record.createdAt.toDate ? record.createdAt.toDate() : new Date(record.createdAt);
      }

      if (!map.has(normalizedSig)) {
        map.set(normalizedSig, {
          signature: normalizedSig,
          message: msg,
          type: (record.type || 'window').replace(/_/g, '').toLowerCase(),
          count: 0,
          distinctUsers: new Set(),
          distinctUrls: new Set(),
          lastSeen: recordDate,
          firstSeen: recordDate,
          instances: [],
          isNoise,
        });
      }

      const entry = map.get(normalizedSig)!;
      entry.count += 1;
      if (record.userId && record.userId !== 'unknown') {
        entry.distinctUsers.add(record.userId);
      }
      if (record.url) {
        entry.distinctUrls.add(record.url);
      }
      if (recordDate > entry.lastSeen) {
        entry.lastSeen = recordDate;
      }
      if (recordDate < entry.firstSeen) {
        entry.firstSeen = recordDate;
      }
      entry.instances.push(record);
    }

    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [logs]);

  // Filter groups
  const filteredGroups = useMemo(() => {
    return aggregatedGroups.filter(group => {
      if (hideNoise && group.isNoise) return false;
      if (filterType !== 'all') {
        const normFilter = filterType.replace(/_/g, '').toLowerCase();
        if (group.type !== normFilter) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesMsg = group.message.toLowerCase().includes(q);
        const matchesType = group.type.toLowerCase().includes(q);
        const matchesUrl = Array.from(group.distinctUrls).some(u => u.toLowerCase().includes(q));
        if (!matchesMsg && !matchesType && !matchesUrl) return false;
      }
      return true;
    });
  }, [aggregatedGroups, hideNoise, filterType, searchQuery]);

  // Summary Metrics
  const totalRawErrors = logs?.length || 0;
  const actionableGroupsCount = aggregatedGroups.filter(g => !g.isNoise).length;
  const affectedUsersCount = useMemo(() => {
    const set = new Set<string>();
    logs?.forEach(e => {
      if (e.userId && e.userId !== 'unknown') set.add(e.userId);
    });
    return set.size;
  }, [logs]);

  const parseDevice = (userAgent?: string) => {
    if (!userAgent) return 'Unknown';
    if (/tauri/i.test(userAgent)) return 'Desktop App';
    if (/Android/i.test(userAgent)) return 'Android App';
    if (/iPhone|iPad/i.test(userAgent)) return 'iOS Device';
    if (/Windows/i.test(userAgent)) return 'Windows Desktop';
    if (/Macintosh/i.test(userAgent)) return 'macOS Shell';
    return 'Web Client';
  };

  const getDeviceIcon = (userAgent?: string) => {
    if (!userAgent) return <Globe className="h-3.5 w-3.5 text-muted-foreground" />;
    if (/tauri/i.test(userAgent)) return <Laptop className="h-3.5 w-3.5 text-orange-500" />;
    if (/Android|iPhone|iPad/i.test(userAgent)) return <Smartphone className="h-3.5 w-3.5 text-blue-500" />;
    return <Laptop className="h-3.5 w-3.5 text-purple-500" />;
  };

  return (
    <div className="space-y-6">
      {/* Top Telemetry Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="bg-card/50">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wider">Total Raw Events</CardDescription>
            <CardTitle className="text-2xl font-bold flex items-center justify-between">
              {totalRawErrors}
              <Bug className="h-5 w-5 text-muted-foreground" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-[11px] text-muted-foreground">Recent logged client events in stream</p>
          </CardContent>
        </Card>

        <Card className="bg-card/50 border-destructive/20">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wider text-destructive">Actionable Error Patterns</CardDescription>
            <CardTitle className="text-2xl font-bold flex items-center justify-between text-destructive">
              {actionableGroupsCount}
              <AlertTriangle className="h-5 w-5 text-destructive" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-[11px] text-muted-foreground">Excluding browser layout noise</p>
          </CardContent>
        </Card>

        <Card className="bg-card/50">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wider">Affected Customers</CardDescription>
            <CardTitle className="text-2xl font-bold flex items-center justify-between">
              {affectedUsersCount}
              <ShieldAlert className="h-5 w-5 text-amber-500" />
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-[11px] text-muted-foreground">Unique accounts that triggered errors</p>
          </CardContent>
        </Card>

        <Card className="bg-card/50">
          <CardHeader className="pb-2">
            <CardDescription className="text-xs font-semibold uppercase tracking-wider">Status</CardDescription>
            <CardTitle className="text-lg font-bold flex items-center gap-2 text-emerald-500">
              <CheckCircle2 className="h-5 w-5" />
              Live Telemetry Active
            </CardTitle>
          </CardHeader>
          <CardContent>
            {onRefresh && (
              <Button size="sm" variant="outline" className="w-full text-xs h-7 mt-1 gap-1.5" onClick={onRefresh}>
                <RefreshCw className="h-3.5 w-3.5" /> Refresh Stream
              </Button>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Filter & Controls Bar */}
      <Card>
        <CardContent className="p-4 flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="relative w-full md:w-80">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input 
              placeholder="Search error message, URL, or type..."
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              className="pl-9 h-9 text-xs"
            />
          </div>

          <div className="flex items-center gap-3 w-full md:w-auto justify-end flex-wrap">
            <Tabs value={filterType} onValueChange={setFilterType} className="h-8">
              <TabsList className="h-8 text-xs">
                <TabsTrigger value="all" className="text-xs h-7">All</TabsTrigger>
                <TabsTrigger value="react" className="text-xs h-7">React</TabsTrigger>
                <TabsTrigger value="window" className="text-xs h-7">Window</TabsTrigger>
                <TabsTrigger value="unhandledrejection" className="text-xs h-7">Promise</TabsTrigger>
                <TabsTrigger value="anomaly" className="text-xs h-7">Anomaly</TabsTrigger>
              </TabsList>
            </Tabs>

            <Button 
              size="sm" 
              variant={hideNoise ? 'secondary' : 'outline'}
              className="text-xs h-8 gap-1.5"
              onClick={() => setHideNoise(!hideNoise)}
            >
              <Filter className="h-3.5 w-3.5" />
              {hideNoise ? 'Noise Filtered (Clean)' : 'Showing Browser Noise'}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Main Aggregated Error Table */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary" />
            Top Recurring Client Errors Across All Users
          </CardTitle>
          <CardDescription className="text-xs">
            Showing {filteredGroups.length} distinct recurring error pattern(s). Click any pattern to inspect individual customer occurrences and device stacks.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? (
            <div className="p-12 text-center text-sm text-muted-foreground">
              <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2 text-primary" />
              Streaming error telemetry from Firestore...
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="p-12 text-center text-sm text-muted-foreground border-t">
              <CheckCircle2 className="h-8 w-8 text-emerald-500 mx-auto mb-2" />
              No matching client errors detected. System is running cleanly.
            </div>
          ) : (
            <div className="divide-y">
              {filteredGroups.map((group, idx) => {
                const isDragError = group.message.includes('start_dragging');
                return (
                  <div 
                    key={idx}
                    onClick={() => setSelectedErrorGroup(group)}
                    className="p-4 hover:bg-muted/30 transition-colors cursor-pointer flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5 flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge 
                          variant={group.type === 'react' ? 'destructive' : group.type === 'anomaly' ? 'secondary' : 'outline'}
                          className="text-[10px] uppercase font-mono px-1.5 py-0"
                        >
                          {group.type}
                        </Badge>
                        {isDragError && (
                          <Badge variant="outline" className="text-[10px] bg-emerald-500/10 text-emerald-600 border-emerald-500/20">
                            Fixed in Tauri ACL
                          </Badge>
                        )}
                        {group.isNoise && (
                          <Badge variant="outline" className="text-[10px] text-muted-foreground">
                            Browser Layout Noise
                          </Badge>
                        )}
                        <span className="text-xs font-semibold text-foreground truncate max-w-[500px]" title={group.message}>
                          {group.message}
                        </span>
                      </div>

                      <div className="flex items-center gap-4 text-[11px] text-muted-foreground flex-wrap">
                        <span className="flex items-center gap-1 font-mono text-[10px]">
                          <Globe className="h-3 w-3" />
                          {Array.from(group.distinctUrls)[0] || 'Unknown URL'}
                          {group.distinctUrls.size > 1 && ` (+${group.distinctUrls.size - 1} more screens)`}
                        </span>
                        <span>·</span>
                        <span className="flex items-center gap-1">
                          <Clock className="h-3 w-3" /> Last hit {format(group.lastSeen, 'MMM d, h:mm a')}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0 self-end md:self-center">
                      <div className="text-right">
                        <div className="text-sm font-bold text-foreground">
                          {group.count} <span className="text-xs font-normal text-muted-foreground">hits</span>
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {group.distinctUsers.size} user{group.distinctUsers.size === 1 ? '' : 's'}
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground" />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Error Pattern Detail Dialog */}
      <Dialog open={!!selectedErrorGroup} onOpenChange={open => !open && setSelectedErrorGroup(null)}>
        <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col">
          <DialogHeader className="shrink-0 pb-3 border-b">
            <div className="flex items-center gap-2 mb-1">
              <Badge variant="destructive" className="text-[10px] uppercase font-mono">
                {selectedErrorGroup?.type}
              </Badge>
              <span className="text-xs text-muted-foreground font-mono">
                {selectedErrorGroup?.count} occurrences across {selectedErrorGroup?.distinctUsers.size} user(s)
              </span>
            </div>
            <DialogTitle className="text-base font-bold break-all">
              {selectedErrorGroup?.message}
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Occurrences recorded on customer devices. Click any instance below to view complete stack trace and customer identity.
            </DialogDescription>
          </DialogHeader>

          <ScrollArea className="flex-1 max-h-[450px] pr-3 my-2">
            <div className="space-y-2.5">
              {selectedErrorGroup?.instances.map((instance, i) => {
                const user = instance.userId ? usersMap[instance.userId] : null;
                const businessName = instance.businessId ? businessesMap[instance.businessId] : null;
                const date = instance.createdAt ? (instance.createdAt.toDate ? instance.createdAt.toDate() : new Date(instance.createdAt)) : new Date();

                return (
                  <div 
                    key={instance.id || i}
                    onClick={() => setInspectedInstance(instance)}
                    className="p-3 rounded-lg border bg-card/60 hover:bg-muted/40 transition-colors cursor-pointer space-y-1.5"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <div className="font-semibold flex items-center gap-1.5">
                        {getDeviceIcon(instance.userAgent)}
                        <span>{user?.name || user?.email || 'Anonymous / Guest'}</span>
                        {businessName && (
                          <span className="text-muted-foreground font-normal">({businessName})</span>
                        )}
                      </div>
                      <span className="text-[10px] text-muted-foreground">
                        {format(date, 'MMM d, yyyy · h:mm a')}
                      </span>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span className="font-mono truncate max-w-[400px]" title={instance.url}>
                        {instance.url}
                      </span>
                      <span className="text-[10px] bg-secondary/50 px-1.5 py-0.5 rounded">
                        {parseDevice(instance.userAgent)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </ScrollArea>

          <DialogFooter className="pt-3 border-t shrink-0 flex items-center justify-between">
            <span className="text-[11px] text-muted-foreground">
              First detected: {selectedErrorGroup && format(selectedErrorGroup.firstSeen, 'PPP')}
            </span>
            <Button size="sm" variant="outline" onClick={() => setSelectedErrorGroup(null)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Single Instance Inspector Dialog */}
      <Dialog open={!!inspectedInstance} onOpenChange={open => !open && setInspectedInstance(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] flex flex-col">
          <DialogHeader className="shrink-0 pb-3 border-b">
            <DialogTitle className="text-base flex items-center gap-2">
              <Bug className="h-4 w-4 text-destructive" />
              Instance Details & Stack Trace
            </DialogTitle>
            <DialogDescription className="text-xs">
              Raw runtime metadata logged by the customer's client shell.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 flex-1 overflow-y-auto py-2 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-muted/40 p-3 rounded-lg">
              <div>
                <p className="text-[10px] text-muted-foreground uppercase font-semibold">User</p>
                <p className="font-medium text-foreground">
                  {inspectedInstance?.userId ? (usersMap[inspectedInstance.userId]?.email || inspectedInstance.userId) : 'Unknown'}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-muted-foreground uppercase font-semibold">Business</p>
                <p className="font-medium text-foreground">
                  {inspectedInstance?.businessId ? (businessesMap[inspectedInstance.businessId] || inspectedInstance.businessId) : 'Unknown'}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-muted-foreground uppercase font-semibold">URL / Route</p>
                <p className="font-mono text-foreground break-all">{inspectedInstance?.url}</p>
              </div>
              <div>
                <p className="text-[10px] text-muted-foreground uppercase font-semibold">Platform</p>
                <p className="text-foreground">{parseDevice(inspectedInstance?.userAgent)}</p>
              </div>
            </div>

            <div>
              <p className="text-[10px] text-muted-foreground uppercase font-semibold mb-1">Error Message</p>
              <div className="p-2.5 rounded bg-destructive/10 border border-destructive/20 font-mono text-[11px] text-destructive break-all">
                {inspectedInstance?.message}
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <p className="text-[10px] text-muted-foreground uppercase font-semibold">Stack Trace</p>
                {inspectedInstance?.stack && (
                  <Button 
                    variant="ghost" 
                    size="sm" 
                    className="h-6 text-[10px] gap-1 px-2"
                    onClick={() => copyStack(inspectedInstance.stack || inspectedInstance.message, inspectedInstance.id)}
                  >
                    <Copy className="h-3 w-3" />
                    {copiedId === inspectedInstance.id ? 'Copied' : 'Copy Stack'}
                  </Button>
                )}
              </div>
              <div className="p-2.5 rounded bg-muted font-mono text-[10px] text-muted-foreground overflow-x-auto whitespace-pre leading-relaxed max-h-56">
                {inspectedInstance?.stack || 'No client stack trace captured.'}
              </div>
            </div>
          </div>

          <DialogFooter className="pt-3 border-t shrink-0">
            <Button size="sm" variant="outline" onClick={() => setInspectedInstance(null)}>
              Done
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default ErrorTelemetry;
