'use client';

import React, { useState, useEffect } from 'react';
import { collection, query, orderBy, limit, getDocs, onSnapshot } from 'firebase/firestore';
import { useFirestore } from '@/firebase';
import { usePOS } from '@/context/pos-context';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Loader2, Bug, Clock, Copy, CheckCircle2, Search, Filter, Layers, List } from 'lucide-react';
import { safeToDate } from '@/lib/utils';
import { formatDistanceToNow } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ErrorTelemetry, ErrorRecord } from '@/components/admin/error-telemetry';

export default function DeveloperLogsPage() {
  const { currentUserProfile, isLoading, user } = usePOS();
  const firestore = useFirestore();
  const [logs, setLogs] = useState<ErrorRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [usersMap, setUsersMap] = useState<Record<string, { name: string, email: string }>>({});
  const [businessesMap, setBusinessesMap] = useState<Record<string, string>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [activeTab, setActiveTab] = useState<'analytics' | 'raw'>('analytics');

  // Super admin check
  const isSuperAdmin = 
    currentUserProfile?.email === 'belloimam431@gmail.com' || 
    currentUserProfile?.email === 'bimex4@gmail.com' ||
    user?.email === 'belloimam431@gmail.com' ||
    user?.email === 'bimex4@gmail.com';

  useEffect(() => {
    if (!isSuperAdmin || !firestore) return;

    // Fetch up to 250 recent errors for comprehensive pattern clustering
    const q = query(
      collection(firestore, 'error_logs'),
      orderBy('createdAt', 'desc'),
      limit(250)
    );

    // Reset the last read timestamp when developer logs are viewed
    if (typeof window !== 'undefined' && isSuperAdmin) {
      localStorage.setItem('zeneva_last_viewed_errors', Date.now().toString());
    }

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const fetchedLogs = snapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      })) as ErrorRecord[];
      setLogs(fetchedLogs);
      setLoading(false);
    }, (error) => {
      console.error("Error fetching logs:", error);
      setLoading(false);
    });

    return () => unsubscribe();
  }, [isSuperAdmin, firestore]);

  useEffect(() => {
    if (!isSuperAdmin || !firestore) return;

    const fetchMappings = async () => {
      try {
        const [usersSnap, businessSnap] = await Promise.all([
          getDocs(collection(firestore, 'users')),
          getDocs(collection(firestore, 'businessInstances'))
        ]);

        const uMap: Record<string, { name: string, email: string }> = {};
        usersSnap.forEach(doc => {
          const data = doc.data();
          uMap[doc.id] = {
            name: data.name || 'Unknown User',
            email: data.email || 'No Email'
          };
        });
        setUsersMap(uMap);

        const bMap: Record<string, string> = {};
        businessSnap.forEach(doc => {
          const data = doc.data();
          bMap[doc.id] = data.name || 'Unnamed Business';
        });
        setBusinessesMap(bMap);
      } catch (err) {
        console.error("Error loading mapping details for logs page:", err);
      }
    };

    fetchMappings();
  }, [isSuperAdmin, firestore]);

  const getDeviceTypeFromUserAgent = (userAgent?: string) => {
    if (!userAgent) return 'Unknown';
    const ua = userAgent.toLowerCase();
    if (ua.includes('tauri')) return 'Desktop App';
    if (ua.includes('android') || ua.includes('iphone') || ua.includes('ipad')) return 'Mobile';
    return 'Web / Browser';
  };

  const copyStack = (stack: string, id: string) => {
    navigator.clipboard.writeText(stack);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  // Older documents wrote `unhandled_rejection`; current ones write `unhandledrejection`
  const normalizeLogType = (value: string) => (value || '').replace(/_/g, '').toLowerCase();

  const filteredLogs = logs.filter(log => {
    const matchesSearch = searchQuery === '' || 
      (log.message && log.message.toLowerCase().includes(searchQuery.toLowerCase())) || 
      (log.url && log.url.toLowerCase().includes(searchQuery.toLowerCase())) ||
      (log.stack && log.stack.toLowerCase().includes(searchQuery.toLowerCase()));
    
    const matchesType = typeFilter === 'all' || normalizeLogType(log.type) === normalizeLogType(typeFilter);
    
    return matchesSearch && matchesType;
  });

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!isSuperAdmin) {
    return (
      <div className="flex h-full flex-col items-center justify-center p-8 text-center max-w-md mx-auto">
        <Bug className="h-16 w-16 text-muted-foreground mb-4 opacity-20" />
        <h1 className="text-2xl font-bold mb-2">Access Denied</h1>
        <p className="text-muted-foreground">You do not have permission to view Developer Logs.</p>
      </div>
    );
  }

  return (
    <div className="p-4 md:p-6 lg:p-8 w-full max-w-none px-4 md:px-8 space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Developer Logs</h1>
          <p className="text-muted-foreground">
            Real-time client telemetry, crash reports, and recurring pattern clustering across all storefronts.
          </p>
        </div>
        <Badge variant="outline" className="gap-1.5 h-7">
          <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
          Live Monitoring Active
        </Badge>
      </div>

      <Tabs value={activeTab} onValueChange={(val) => setActiveTab(val as 'analytics' | 'raw')} className="space-y-6">
        <TabsList className="bg-muted p-1">
          <TabsTrigger value="analytics" className="gap-2 text-xs font-medium">
            <Layers className="h-4 w-4" />
            Aggregated Error Analytics
          </TabsTrigger>
          <TabsTrigger value="raw" className="gap-2 text-xs font-medium">
            <List className="h-4 w-4" />
            Raw Event Feed ({logs.length})
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Aggregated Error Analytics */}
        <TabsContent value="analytics" className="mt-0 space-y-6">
          <ErrorTelemetry 
            logs={logs}
            loading={loading}
            usersMap={usersMap}
            businessesMap={businessesMap}
          />
        </TabsContent>

        {/* Tab 2: Raw Event Stream */}
        <TabsContent value="raw" className="mt-0 space-y-6">
          <Card className="border shadow-sm">
            <CardHeader className="bg-muted/30 pb-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <CardTitle className="text-lg">Recent Errors (Stream)</CardTitle>
                  <CardDescription>Individual event stream from client apps</CardDescription>
                </div>
                <div className="flex flex-col sm:flex-row items-center gap-2">
                  <div className="relative w-full sm:w-64">
                    <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                    <Input
                      type="search"
                      placeholder="Search errors..."
                      className="pl-8 h-9 text-xs"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                    />
                  </div>
                  <Select value={typeFilter} onValueChange={setTypeFilter}>
                    <SelectTrigger className="w-full sm:w-36 h-9 text-xs">
                      <div className="flex items-center gap-2">
                        <Filter className="h-4 w-4" />
                        <SelectValue placeholder="Type" />
                      </div>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Types</SelectItem>
                      <SelectItem value="react">UI (React)</SelectItem>
                      <SelectItem value="window">Runtime</SelectItem>
                      <SelectItem value="unhandledrejection">Promise</SelectItem>
                      <SelectItem value="api">API</SelectItem>
                      <SelectItem value="anomaly">Anomaly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              {loading ? (
                <div className="flex items-center justify-center py-12 text-muted-foreground">
                  <Loader2 className="h-6 w-6 animate-spin mr-2" />
                  Fetching logs...
                </div>
              ) : logs.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <CheckCircle2 className="h-12 w-12 text-green-500/50 mb-4" />
                  <h3 className="text-lg font-medium">All Systems Nominal</h3>
                  <p className="text-sm text-muted-foreground">No recent errors have been logged.</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow className="bg-muted/50">
                        <TableHead className="w-[180px]">Time</TableHead>
                        <TableHead className="w-[100px]">Type</TableHead>
                        <TableHead className="min-w-[300px]">Error Message</TableHead>
                        <TableHead className="w-[150px]">IDs</TableHead>
                        <TableHead className="w-[100px] text-right">Actions</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredLogs.map((log) => (
                        <TableRow key={log.id} className="group">
                          <TableCell className="align-top whitespace-nowrap pt-4">
                            <div className="flex items-center text-xs text-muted-foreground">
                              <Clock className="mr-1 h-3 w-3" />
                              {log.createdAt ? formatDistanceToNow(safeToDate(log.createdAt), { addSuffix: true }) : 'Just now'}
                            </div>
                          </TableCell>
                          <TableCell className="align-top pt-4">
                            <Badge variant="secondary" className="capitalize text-[10px]">
                              {log.type}
                            </Badge>
                          </TableCell>
                          <TableCell className="align-top pt-4 max-w-[200px] sm:max-w-md break-words whitespace-normal">
                            <div className="font-semibold text-destructive text-sm mb-1 break-words whitespace-normal">{log.message}</div>
                            {log.url && (
                              <div className="text-[10px] text-primary hover:underline truncate mb-2" title={log.url}>
                                <a href={log.url} target="_blank" rel="noopener noreferrer">
                                  {log.url}
                                </a>
                              </div>
                            )}
                            {log.stack && (
                              <div className="bg-muted/50 p-2 rounded-md text-[10px] font-mono text-muted-foreground max-h-24 overflow-y-auto whitespace-pre-wrap break-words">
                                {log.stack}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="align-top pt-4">
                            <div className="space-y-2">
                              <div className="text-[10px] text-muted-foreground">
                                <span className="font-semibold block mb-0.5">Device / Agent:</span>
                                <Badge variant="outline" className="text-[9px] px-1 py-0 font-normal capitalize">
                                  {getDeviceTypeFromUserAgent(log.userAgent)}
                                </Badge>
                                <span className="block text-[8px] text-muted-foreground/60 truncate max-w-[150px] mt-1" title={log.userAgent}>
                                  {log.userAgent}
                                </span>
                              </div>
                              <div className="text-[10px] text-muted-foreground" title="User ID">
                                <span className="font-semibold block">User:</span>
                                {log.userId && usersMap[log.userId] ? (
                                  <div className="bg-muted/50 p-1 rounded border mt-0.5 space-y-0.5 max-w-[150px]">
                                    <div className="font-bold text-foreground truncate">{usersMap[log.userId].name}</div>
                                    <div className="text-[8px] text-muted-foreground truncate">{usersMap[log.userId].email}</div>
                                  </div>
                                ) : (
                                  <span className="font-mono text-[9px]">{log.userId || 'Guest'}</span>
                                )}
                              </div>
                              <div className="text-[10px] text-muted-foreground" title="Business ID">
                                <span className="font-semibold block">Business:</span>
                                {log.businessId && businessesMap[log.businessId] ? (
                                  <span className="font-semibold text-foreground text-[9px] block truncate max-w-[150px]" title={businessesMap[log.businessId]}>
                                    {businessesMap[log.businessId]}
                                  </span>
                                ) : (
                                  <span className="font-mono text-[9px]">{log.businessId || 'N/A'}</span>
                                )}
                              </div>
                            </div>
                          </TableCell>
                          <TableCell className="align-top text-right pt-4">
                            <Button 
                              variant="outline" 
                              size="sm" 
                              className="h-7 text-[10px] gap-1"
                              onClick={() => copyStack(log.stack || log.message, log.id)}
                            >
                              {copiedId === log.id ? <CheckCircle2 className="h-3 w-3 text-green-500" /> : <Copy className="h-3 w-3" />}
                              {copiedId === log.id ? 'Copied' : 'Copy'}
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                      {filteredLogs.length === 0 && logs.length > 0 && (
                        <TableRow>
                          <TableCell colSpan={5} className="text-center py-12 text-muted-foreground">
                            No errors match your filters.
                          </TableCell>
                        </TableRow>
                      )}
                    </TableBody>
                  </Table>
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}
