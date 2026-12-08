'use client';

import * as React from 'react';
import { useFirestore, useMemoFirebase, useCollection } from '@/firebase';
import { collection, query, orderBy, limit, doc, writeBatch, updateDoc } from 'firebase/firestore';
import { usePOS } from '@/context/pos-context';
import type { UserNotification, AdminNotification } from '@/types';
import { format, formatDistanceToNow } from 'date-fns';
import { safeToDate, cn } from '@/lib/utils';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Bell,
  Globe,
  X,
  CheckCircle2,
  Trash2,
  ArrowLeft,
  ExternalLink,
  ArrowUpRight,
  PackageX,
  CalendarClock,
  Users,
  ShoppingBag,
  ShieldAlert,
  RefreshCw,
} from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Markdown } from '@/components/ai-insights/markdown';
import { openExternal } from '@/lib/platform';
import { NOTIFICATION_FETCH_LIMIT } from '@/lib/lifecycle-notifications';
import {
  filterVisibleAnnouncements,
  isExternalNotificationLink,
  notificationDetailLink,
  resolveNotificationLink,
} from '@/lib/notification-links';
import {
  buildLiveBusinessAlerts,
  composeBalancedNotificationFeed,
  loadAcknowledgedLiveAlerts,
  saveAcknowledgedLiveAlerts,
  type NotificationCategory,
  type UnifiedNotification,
} from '@/lib/business-notifications';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';

function getCategoryVisual(category: NotificationCategory, origin: 'business' | 'zeneva', severity: 'critical' | 'warning' | 'info') {
  if (origin === 'zeneva') {
    return {
      icon: Globe,
      badge: 'ZENEVA UPDATE',
      iconBg: 'bg-sky-500/10 text-sky-600 dark:text-sky-400 group-hover:bg-sky-500/20',
      badgeClass: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
    };
  }
  switch (category) {
    case 'expiry':
      return {
        icon: CalendarClock,
        badge: 'EXPIRY ALERT',
        iconBg: severity === 'critical'
          ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 group-hover:bg-rose-500/20'
          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400 group-hover:bg-amber-500/20',
        badgeClass: severity === 'critical'
          ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
          : 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
      };
    case 'inventory':
      return {
        icon: PackageX,
        badge: 'STOCK ALERT',
        iconBg: severity === 'critical'
          ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400 group-hover:bg-rose-500/20'
          : 'bg-orange-500/10 text-orange-600 dark:text-orange-400 group-hover:bg-orange-500/20',
        badgeClass: severity === 'critical'
          ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
          : 'bg-orange-500/10 text-orange-600 dark:text-orange-400',
      };
    case 'debt':
      return {
        icon: Users,
        badge: 'DEBTORS',
        iconBg: 'bg-orange-500/10 text-orange-600 dark:text-orange-400 group-hover:bg-orange-500/20',
        badgeClass: 'bg-orange-500/10 text-orange-600 dark:text-orange-400',
      };
    case 'order':
      return {
        icon: ShoppingBag,
        badge: 'ONLINE ORDER',
        iconBg: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 group-hover:bg-emerald-500/20',
        badgeClass: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
      };
    case 'audit':
      return {
        icon: ShieldAlert,
        badge: 'AUDIT LOG',
        iconBg: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 group-hover:bg-rose-500/20',
        badgeClass: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
      };
    case 'sync':
      return {
        icon: RefreshCw,
        badge: 'SYNC QUEUE',
        iconBg: 'bg-rose-500/10 text-rose-600 dark:text-rose-400 group-hover:bg-rose-500/20',
        badgeClass: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
      };
    default:
      return {
        icon: Bell,
        badge: 'STORE ALERT',
        iconBg: 'bg-primary/10 text-primary group-hover:bg-primary/20',
        badgeClass: 'bg-primary/10 text-primary',
      };
  }
}

export default function NotificationsPage() {
  const firestore = useFirestore();
  const {
    currentUserProfile,
    business,
    products,
    receipts,
    customers,
    onlineOrders,
    auditLogs,
    queuedActions,
    isOnline,
    currencySymbol,
  } = usePOS();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();

  const [activeTab, setActiveTab] = React.useState<'overview' | 'business' | 'zeneva'>('overview');
  const [ackLiveAlerts, setAckLiveAlerts] = React.useState<Set<string>>(() => new Set());

  React.useEffect(() => {
    setAckLiveAlerts(loadAcknowledgedLiveAlerts(business?.id));
  }, [business?.id]);

  const userNotificationsQuery = useMemoFirebase(
    () =>
      currentUserProfile
        ? query(
            collection(firestore, `users/${currentUserProfile.id}/notifications`),
            orderBy('createdAt', 'desc'),
            limit(NOTIFICATION_FETCH_LIMIT),
          )
        : null,
    [firestore, currentUserProfile?.id],
  );
  const { data: userNotifications, isLoading: isLoadingUserNotifications } =
    useCollection<UserNotification>(userNotificationsQuery);

  const adminNotificationsQuery = useMemoFirebase(
    () =>
      currentUserProfile
        ? query(
            collection(firestore, 'notifications'),
            orderBy('createdAt', 'desc'),
            limit(NOTIFICATION_FETCH_LIMIT),
          )
        : null,
    [currentUserProfile, firestore],
  );
  const { data: adminNotifications, isLoading: isLoadingAdminNotifications } =
    useCollection<AdminNotification>(adminNotificationsQuery);

  const visibleAnnouncements = React.useMemo(
    () => filterVisibleAnnouncements(adminNotifications as any[], currentUserProfile?.email),
    [adminNotifications, currentUserProfile?.email],
  );

  const isRestricted = React.useMemo(() => {
    if (!currentUserProfile) return true;
    const role = currentUserProfile.role as string;
    const hasReports =
      currentUserProfile.permissions?.view_reports ??
      (role === 'admin' || role === 'owner' || role === 'super-admin');
    return !hasReports;
  }, [currentUserProfile]);

  const liveBusinessAlerts = React.useMemo(
    () =>
      buildLiveBusinessAlerts({
        products,
        receipts,
        customers,
        onlineOrders,
        auditLogs,
        queuedActions,
        isOnline,
        currencySymbol: currencySymbol || '₦',
        isRestricted,
        acknowledgedKeys: ackLiveAlerts,
      }),
    [
      products,
      receipts,
      customers,
      onlineOrders,
      auditLogs,
      queuedActions,
      isOnline,
      currencySymbol,
      isRestricted,
      ackLiveAlerts,
    ],
  );

  const feed = React.useMemo(() => {
    if (isLoadingUserNotifications || isLoadingAdminNotifications) {
      return {
        balanced: liveBusinessAlerts,
        business: liveBusinessAlerts,
        zeneva: [] as UnifiedNotification[],
        unreadCount: liveBusinessAlerts.filter((a) => !a.read).length,
        businessUnreadCount: liveBusinessAlerts.filter((a) => !a.read).length,
      };
    }
    return composeBalancedNotificationFeed({
      liveBusinessAlerts,
      userNotifications,
      visibleAnnouncements,
      maxBalanced: 50,
      maxZenevaInBalanced: 3,
    });
  }, [
    liveBusinessAlerts,
    userNotifications,
    visibleAnnouncements,
    isLoadingUserNotifications,
    isLoadingAdminNotifications,
  ]);

  // Lookup pool across all buckets so deep links (?n= or ?g=) always resolve
  const lookupPool = React.useMemo(() => [...feed.business, ...feed.zeneva], [feed.business, feed.zeneva]);

  const displayedNotifications = React.useMemo(() => {
    if (activeTab === 'business') return feed.business;
    if (activeTab === 'zeneva') return feed.zeneva;
    return feed.balanced;
  }, [activeTab, feed]);

  const unreadCount = feed.unreadCount;

  /* --- the detail panel, driven entirely by the URL ----------------------- */

  const selectedUserId = searchParams.get('n');
  const selectedGlobalId = searchParams.get('g');
  const selectedId = selectedUserId || selectedGlobalId;

  const selected = React.useMemo(() => {
    if (!selectedId) return null;
    const wantGlobal = !!selectedGlobalId;
    return (
      lookupPool.find((n) => n.id === selectedId && !!n.isGlobal === wantGlobal) || null
    );
  }, [lookupPool, selectedId, selectedGlobalId]);

  const closeDetail = React.useCallback(() => {
    router.replace('/notifications', { scroll: false });
  }, [router]);

  const markAsRead = React.useCallback(
    async (notif: UnifiedNotification) => {
      if (notif.isLive && notif.ackKey) {
        const nextAck = new Set(ackLiveAlerts);
        nextAck.add(notif.ackKey);
        setAckLiveAlerts(nextAck);
        saveAcknowledgedLiveAlerts(business?.id, nextAck);
        return;
      }
      if (!currentUserProfile || !firestore) return;
      if (notif.isGlobal || notif.read) return;
      try {
        await updateDoc(
          doc(firestore, `users/${currentUserProfile.id}/notifications`, notif.id),
          { read: true },
        );
      } catch (e) {
        console.error('Error marking notification as read:', e);
      }
    },
    [currentUserProfile, firestore, ackLiveAlerts, business?.id],
  );

  const handleMarkAllAsRead = React.useCallback(async () => {
    if (!currentUserProfile || unreadCount === 0) return;

    if (liveBusinessAlerts.length > 0) {
      const nextAck = new Set(ackLiveAlerts);
      liveBusinessAlerts.forEach((a) => {
        if (a.ackKey) nextAck.add(a.ackKey);
      });
      setAckLiveAlerts(nextAck);
      saveAcknowledgedLiveAlerts(business?.id, nextAck);
    }

    if (userNotifications && firestore) {
      const unreadDocs = userNotifications.filter((n) => !n.read);
      if (unreadDocs.length > 0) {
        const batch = writeBatch(firestore);
        unreadDocs.forEach((notif) => {
          const notifRef = doc(firestore, `users/${currentUserProfile.id}/notifications`, notif.id);
          batch.update(notifRef, { read: true });
        });
        await batch.commit().catch(console.error);
      }
    }
    toast({ title: 'All notifications marked as read' });
  }, [currentUserProfile, unreadCount, liveBusinessAlerts, ackLiveAlerts, business?.id, userNotifications, firestore, toast]);

  const handleDeleteNotification = React.useCallback(
    async (notifId: string, isGlobal: boolean) => {
      if (!currentUserProfile || isGlobal || !firestore) return;
      try {
        const notifRef = doc(firestore, `users/${currentUserProfile.id}/notifications`, notifId);
        const batch = writeBatch(firestore);
        batch.delete(notifRef);
        await batch.commit();
        toast({ title: 'Notification deleted' });
      } catch (error) {
        console.error('Error deleting notification:', error);
        toast({ variant: 'destructive', title: 'Failed to delete notification' });
      }
    },
    [currentUserProfile, firestore, toast],
  );

  const handleClearAll = React.useCallback(async () => {
    if (!currentUserProfile || !userNotifications || !firestore || userNotifications.length === 0) return;
    try {
      const batch = writeBatch(firestore);
      userNotifications.forEach((notif) => {
        const notifRef = doc(firestore, `users/${currentUserProfile.id}/notifications`, notif.id);
        batch.delete(notifRef);
      });
      await batch.commit();
      toast({ title: 'Saved notifications cleared' });
    } catch (error) {
      console.error('Error clearing notifications:', error);
      toast({ variant: 'destructive', title: 'Failed to clear notifications' });
    }
  }, [currentUserProfile, userNotifications, firestore, toast]);

  const handleNotificationClick = React.useCallback(
    (notif: UnifiedNotification) => {
      void markAsRead(notif);
      if (notif.isLive && notif.link) {
        router.push(notif.link);
        return;
      }
      router.replace(notificationDetailLink(notif), { scroll: false });
    },
    [markAsRead, router],
  );

  const selectedDestination = React.useMemo(() => {
    if (!selected) return null;
    const link = resolveNotificationLink(selected as any);
    if (!link || link.startsWith('/notifications')) return null;
    return link;
  }, [selected]);

  const openDestination = React.useCallback(async () => {
    if (!selectedDestination) return;
    if (isExternalNotificationLink(selectedDestination)) {
      await openExternal(selectedDestination);
      return;
    }
    router.push(selectedDestination);
  }, [selectedDestination, router]);

  return (
    <div className="max-w-4xl mx-auto py-6 sm:py-10 px-4">
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-2 mb-2">
            <Button variant="ghost" size="icon" asChild className="h-8 w-8 -ml-2">
              <Link href="/dashboard">
                <ArrowLeft className="h-4 w-4" />
              </Link>
            </Button>
            <h1 className="text-3xl font-black tracking-tight flex items-center gap-2 text-foreground">
              Business Alerts
              {unreadCount > 0 && (
                <Badge className="bg-primary hover:bg-primary text-primary-foreground font-bold rounded-full px-2">
                  {unreadCount} new
                </Badge>
              )}
            </h1>
          </div>
          <p className="text-muted-foreground text-sm">
            Real-time stock, expiry, debtor, and order alerts for your store — plus essential Zeneva updates.
          </p>
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <Button
            variant="outline"
            className="flex-1 sm:flex-none border-primary/20 text-primary hover:bg-primary/5"
            onClick={handleMarkAllAsRead}
            disabled={unreadCount === 0}
          >
            <CheckCircle2 className="mr-2 h-4 w-4" />
            Mark all read
          </Button>
          <Button
            variant="outline"
            className="flex-1 sm:flex-none border-destructive/20 text-destructive hover:bg-destructive/10"
            onClick={handleClearAll}
            disabled={!userNotifications || userNotifications.length === 0}
          >
            <Trash2 className="mr-2 h-4 w-4" />
            Clear History
          </Button>
        </div>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as 'overview' | 'business' | 'zeneva')}
        className="mb-6"
      >
        <TabsList className="grid w-full sm:w-auto sm:inline-grid grid-cols-3">
          <TabsTrigger value="overview" className="gap-1.5">
            <span>Overview</span>
            <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-semibold">
              {feed.balanced.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="business" className="gap-1.5">
            <span>My Business</span>
            <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-semibold">
              {feed.business.length}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="zeneva" className="gap-1.5">
            <span>Zeneva Updates</span>
            <Badge variant="secondary" className="h-4 px-1.5 text-[10px] font-semibold">
              {feed.zeneva.length}
            </Badge>
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="space-y-4">
        {isLoadingUserNotifications && isLoadingAdminNotifications && displayedNotifications.length === 0 ? (
          <div className="flex flex-col gap-4">
            {[1, 2, 3].map((i) => (
              <Card key={i} className="animate-pulse bg-muted/50 border-none shadow-sm">
                <CardContent className="p-6 h-24" />
              </Card>
            ))}
          </div>
        ) : displayedNotifications.length > 0 ? (
          <div className="grid gap-3.5 animate-in fade-in slide-in-from-bottom-4 duration-300">
            {displayedNotifications.map((notif) => {
              const visual = getCategoryVisual(notif.category, notif.origin, notif.severity);
              const Icon = visual.icon;
              return (
                <Card
                  key={`${notif.isLive ? 'l' : notif.isGlobal ? 'g' : 'u'}-${notif.id}`}
                  className={cn(
                    'overflow-hidden border transition-all hover:shadow-md cursor-pointer group hover:bg-muted/30',
                    !notif.isGlobal && !notif.read
                      ? notif.severity === 'critical'
                        ? 'bg-rose-500/[0.04] border-l-4 border-l-rose-500 shadow-sm'
                        : 'bg-primary/5 border-l-4 border-l-primary shadow-sm'
                      : 'bg-card border-border/50 shadow-sm',
                  )}
                  onClick={() => handleNotificationClick(notif)}
                >
                  <CardContent className="p-4 sm:p-5 flex gap-4">
                    <div
                      className={cn(
                        'h-10 w-10 sm:h-11 sm:w-11 shrink-0 rounded-xl flex items-center justify-center transition-colors',
                        visual.iconBg,
                      )}
                    >
                      <Icon className="h-5 w-5" />
                    </div>

                    <div className="flex-1 space-y-1.5 min-w-0">
                      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-1">
                        <h4
                          className={cn(
                            'font-bold text-sm sm:text-base leading-snug group-hover:text-primary transition-colors',
                            !notif.read && 'text-foreground',
                          )}
                        >
                          {notif.title}
                        </h4>
                        <span className="text-xs font-medium text-muted-foreground/80 shrink-0 mt-1 sm:mt-0 bg-muted/50 px-2 py-0.5 rounded-full">
                          {notif.isLive
                            ? 'Live now'
                            : notif.createdAt
                              ? formatDistanceToNow(safeToDate(notif.createdAt), { addSuffix: true })
                              : ''}
                        </span>
                      </div>

                      <Markdown className="text-sm text-muted-foreground leading-relaxed break-words pr-4">
                        {notif.body || ''}
                      </Markdown>

                      <div className="pt-2 flex items-center gap-3">
                        <Badge
                          variant="secondary"
                          className={cn(
                            'text-[10px] font-mono py-0 px-2 h-5 flex items-center border-0',
                            visual.badgeClass,
                          )}
                        >
                          {visual.badge}
                        </Badge>

                        {notif.isLive && notif.link && (
                          <span className="text-xs font-semibold text-primary inline-flex items-center gap-1 ml-auto">
                            Review now <ArrowUpRight className="h-3.5 w-3.5" />
                          </span>
                        )}

                        {!notif.isGlobal && !notif.isLive && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-6 px-2 text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 ml-auto opacity-0 group-hover:opacity-100 transition-opacity"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteNotification(notif.id, false);
                            }}
                          >
                            <X className="h-3 w-3 mr-1" />
                            Delete
                          </Button>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        ) : (
          <div className="h-[45vh] flex flex-col items-center justify-center text-center bg-muted/20 rounded-2xl border border-dashed p-8">
            <div className="h-20 w-20 rounded-full bg-muted flex items-center justify-center mb-5 shadow-inner">
              <Bell className="h-9 w-9 text-muted-foreground/40" />
            </div>
            <h3 className="text-xl font-bold text-foreground mb-2">You&apos;re all caught up!</h3>
            <p className="text-muted-foreground text-sm max-w-md mx-auto">
              {activeTab === 'zeneva'
                ? 'No Zeneva platform announcements at the moment.'
                : 'Your inventory, invoices, and orders look healthy right now. Business alerts will appear here automatically whenever action is needed.'}
            </p>
            <Button asChild variant="outline" className="mt-6">
              <Link href="/dashboard">Return to Dashboard</Link>
            </Button>
          </div>
        )}
      </div>

      {/* Detail drawer for persisted notifications (?n=<id> or ?g=<id>) */}
      <Sheet open={!!selectedId} onOpenChange={(open) => { if (!open) closeDetail(); }}>
        <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto sm:max-w-2xl sm:mx-auto rounded-t-2xl">
          {selected ? (
            <>
              <SheetHeader className="text-left space-y-3 pr-8">
                <div className="flex items-center gap-2 flex-wrap">
                  <Badge
                    variant="secondary"
                    className={cn(
                      'text-[10px] font-mono py-0 px-2 h-5 flex items-center',
                      selected.origin === 'zeneva'
                        ? 'bg-sky-500/10 text-sky-600'
                        : 'bg-primary/10 text-primary',
                    )}
                  >
                    {selected.origin === 'zeneva'
                      ? 'ZENEVA UPDATE'
                      : ((selected as any).type || 'STORE ALERT').toUpperCase()}
                  </Badge>
                  {selected.createdAt && (
                    <span className="text-xs text-muted-foreground">
                      {format(safeToDate(selected.createdAt), 'PPp')}
                    </span>
                  )}
                </div>
                <SheetTitle className="text-xl font-bold leading-snug">{selected.title}</SheetTitle>
              </SheetHeader>

              <div className="py-5">
                <Markdown className="text-sm leading-relaxed text-foreground/90 break-words">
                  {selected.body || ''}
                </Markdown>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 border-t pt-4">
                <Button variant="ghost" onClick={closeDetail}>
                  Close
                </Button>
                {selectedDestination && (
                  <Button onClick={openDestination} className="gap-2">
                    {isExternalNotificationLink(selectedDestination) ? (
                      <>
                        Open link <ExternalLink className="h-4 w-4" />
                      </>
                    ) : (
                      <>
                        Go to {selectedDestination.replace(/^\//, '')}{' '}
                        <ArrowUpRight className="h-4 w-4" />
                      </>
                    )}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <>
              <SheetHeader className="text-left">
                <SheetTitle className="text-lg font-bold">
                  {isLoadingUserNotifications || isLoadingAdminNotifications
                    ? 'Opening notification…'
                    : 'This notification is no longer available'}
                </SheetTitle>
              </SheetHeader>
              {!(isLoadingUserNotifications || isLoadingAdminNotifications) && (
                <p className="py-5 text-sm text-muted-foreground">
                  It may have been cleared, or it is older than the most recent {NOTIFICATION_FETCH_LIMIT} shown here.
                </p>
              )}
              <div className="flex justify-end border-t pt-4">
                <Button variant="ghost" onClick={closeDetail}>
                  Close
                </Button>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
