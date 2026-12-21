'use client';

import React, { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { X, Minus, Square, Copy, ArrowLeft, ArrowRight, RefreshCw, Pause, Play } from 'lucide-react';
import { cn } from '@/lib/utils';
import { AppConfig } from '@/lib/config';
import { CachedImage } from '@/components/shared/cached-image';
import { requestUpdateRestart, useUpdateStatus } from '@/lib/update-status';
import { getShadowActions, openShadowInbox, useShadowStatus } from '@/lib/shadow-status';
import { usePOS } from '@/context/pos-context';

export function DesktopTitleBar() {
  const router = useRouter();
  const pathname = usePathname();
  const { business } = usePOS();
  const update = useUpdateStatus();
  const shadow = useShadowStatus();
  const totalShadowStaged = shadow.stagedProducts + shadow.stagedCustomers + shadow.stagedSales;
  const showShadowPill = shadow.status !== 'idle' || totalShadowStaged > 0;
  const [isTauri, setIsTauri] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  
  const displayLogo = business?.settings?.logoUrl || AppConfig.logoIconUrl;

  useEffect(() => {
    // Check if we are in Tauri or Web
    const checkTauri = async () => {
      try {
        const { getCurrentWindow } = await import('@tauri-apps/api/window');
        if (getCurrentWindow()) {
          const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent);
          if (isMobile) {
            setIsTauri(false);
            return;
          }
          setIsTauri(true);
          if (typeof document !== 'undefined') {
            document.documentElement.classList.add('is-desktop-tauri');
            document.documentElement.setAttribute('data-tauri-desktop', 'true');
            document.documentElement.style.setProperty('--tauri-title-height', '2.25rem');
            document.body.classList.add('is-desktop', 'is-desktop-tauri');
          }
          const win = getCurrentWindow();
          setIsMaximized(await win.isMaximized());
        }
      } catch {
        // Not in Tauri
        setIsTauri(false);
      }
    };

    checkTauri();
    
    // Listen for resize to update maximized state
    window.addEventListener('resize', () => {
       import('@tauri-apps/api/window').then(m => m.getCurrentWindow().isMaximized().then(setIsMaximized)).catch(() => {});
    });
  }, []);

  if (!isTauri || pathname === '/customer-display') return null;

  const handleMinimize = async () => {
    if (!isTauri) return;
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      await win.minimize();
    } catch (err) {
      console.error('Minimize failed:', err);
    }
  };

  const handleMaximize = async () => {
    if (!isTauri) return;
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      await win.toggleMaximize();
    } catch (err) {
      console.error('Maximize toggle failed:', err);
    }
  };

  const handleClose = async () => {
    if (!isTauri) return;
    try {
      const { getCurrentWindow } = await import('@tauri-apps/api/window');
      const win = getCurrentWindow();
      // Trigger the native close request — Rust intercepts this to hide to tray
      await win.close();
    } catch (err) {
      console.error('Close failed:', err);
    }
  };

  return (
    <div 
      data-tauri-drag-region
      className="h-9 w-full bg-background border-b border-border/40 flex items-center justify-between select-none fixed top-0 left-0 z-[9999] no-print"
    >
      <div className="flex items-center gap-2.5 px-4" data-tauri-drag-region>
         {/* Premium Logo Container */}
         <div className="h-6 w-6 relative">
            <div className="absolute inset-0 bg-primary/20 rounded-lg blur-[2px] animate-pulse"></div>
            <CachedImage src={displayLogo} alt="Zeneva" className="h-6 w-6 relative z-10 drop-shadow-sm" />
         </div>
         <div className="flex flex-col" data-tauri-drag-region>
            <span className="text-[10px] font-black tracking-[0.25em] text-primary/90 leading-none">ZENEVA</span>
            <div className="flex items-center gap-1.5 mt-0.5">
               <span className="text-[8px] font-semibold text-muted-foreground uppercase tracking-widest leading-none">Desktop v{AppConfig.version}</span>
               <div className="h-1 w-1 rounded-full bg-emerald-500 animate-pulse"></div>
            </div>
         </div>

         {/* Navigation History Controls */}
         <div 
           className="flex items-center gap-1 ml-2 pl-2 border-l border-border/40"
           style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
         >
           <button
             onClick={() => {
               if (typeof window !== 'undefined' && window.history.length > 1) {
                 router.back();
               }
             }}
             className="h-6 w-6 flex items-center justify-center rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-all active:scale-95"
             title="Go Back"
             aria-label="Go Back"
           >
             <ArrowLeft className="h-3.5 w-3.5" />
           </button>
           <button
             onClick={() => {
               if (typeof window !== 'undefined') {
                 window.history.forward();
               }
             }}
             className="h-6 w-6 flex items-center justify-center rounded-md hover:bg-muted text-muted-foreground hover:text-foreground transition-all active:scale-95"
             title="Go Forward"
             aria-label="Go Forward"
           >
             <ArrowRight className="h-3.5 w-3.5" />
           </button>
         </div>
      </div>

      <div
        data-tauri-drag-region
        className="flex-1 h-full cursor-default flex items-center justify-center gap-2 min-w-0 px-3"
      >
        {showShadowPill && (
          <div
            className={cn(
              'flex items-center gap-1.5 h-6 pl-2 pr-1 rounded-full border bg-muted/50 max-w-[340px]',
              shadow.diagnostic ? 'border-amber-500/70 bg-amber-500/10' : 'border-border/60',
            )}
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            title={shadow.diagnostic || undefined}
          >
            <span
              className={cn(
                'h-1.5 w-1.5 shrink-0 rounded-full',
                shadow.diagnostic
                  ? 'bg-amber-500 animate-pulse'
                  : shadow.status === 'active'
                    ? 'bg-emerald-500 animate-pulse'
                    : shadow.status === 'paused'
                      ? 'bg-amber-500'
                      : 'bg-primary',
              )}
            />
            {shadow.targetIcon && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={shadow.targetIcon}
                alt=""
                className="h-3.5 w-3.5 shrink-0 rounded-sm object-contain"
              />
            )}
            <span className="truncate text-[10px] font-semibold text-muted-foreground">
              {shadow.status === 'active'
                ? `Watching ${shadow.targetAppName || 'Old POS'}`
                : shadow.status === 'paused'
                  ? `Paused · ${shadow.targetAppName || 'Old POS'}`
                  : shadow.status === 'completed'
                    ? `48h Ready · ${shadow.targetAppName || 'Old POS'}`
                    : 'Shadow Inbox'}
              {' · '}
              <span className="tabular-nums text-foreground">
                {totalShadowStaged} {totalShadowStaged === 1 ? 'item' : 'items'}
              </span>
            </span>
            {shadow.status === 'active' && (
              <button
                type="button"
                onClick={() => void getShadowActions()?.pause()}
                className="h-4 w-4 flex items-center justify-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground transition-colors"
                title="Pause 48h Shadow Watch"
                aria-label="Pause Shadow Watch"
              >
                <Pause className="h-2.5 w-2.5" />
              </button>
            )}
            {shadow.status === 'paused' && (
              <button
                type="button"
                onClick={() => void getShadowActions()?.resume()}
                className="h-4 w-4 flex items-center justify-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground transition-colors"
                title="Resume 48h Shadow Watch"
                aria-label="Resume Shadow Watch"
              >
                <Play className="h-2.5 w-2.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => openShadowInbox()}
              className="h-5 rounded-full px-2 text-[10px] font-bold bg-primary text-primary-foreground hover:bg-primary/90 transition-colors shrink-0"
            >
              Review
            </button>
          </div>
        )}

        {(update.phase === 'downloading' || update.phase === 'ready') && (
          <div
            className="flex items-center gap-2 h-6 pl-2.5 pr-1 rounded-full border border-border/60 bg-muted/50"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            {update.phase === 'downloading' ? (
              <>
                <RefreshCw className="h-3 w-3 animate-spin text-primary" />
                <span className="text-[10px] font-semibold tabular-nums text-muted-foreground">
                  v{update.version} · {update.progress}%
                </span>
                <div className="mr-1.5 h-1 w-8 overflow-hidden rounded-full bg-border">
                  <div
                    className="h-full bg-primary transition-[width] duration-300"
                    style={{ width: `${update.progress}%` }}
                  />
                </div>
              </>
            ) : (
              <>
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                <span className="text-[10px] font-semibold text-muted-foreground">
                  v{update.version} ready
                </span>
                <button
                  onClick={() => requestUpdateRestart()}
                  disabled={update.restarting}
                  className="h-5 rounded-full px-2.5 text-[10px] font-bold bg-primary text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-60"
                >
                  {update.restarting ? 'Restarting…' : 'Restart'}
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center h-full" style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}>
        <button 
          onClick={handleMinimize}
          className="h-full w-12 flex items-center justify-center hover:bg-muted/80 transition-all active:scale-95"
          title="Minimize"
        >
          <Minus className="h-3.5 w-3.5 text-muted-foreground/80" />
        </button>
        <button 
          onClick={handleMaximize}
          className="h-full w-12 flex items-center justify-center hover:bg-muted/80 transition-all active:scale-95"
          title={isMaximized ? "Restore" : "Maximize"}
        >
          {isMaximized ? (
            <Copy className="h-3 w-3 text-muted-foreground/80 -rotate-90" />
          ) : (
            <Square className="h-3 w-3 text-muted-foreground/80" />
          )}
        </button>
        <button 
          onClick={handleClose}
          className="h-full w-12 flex items-center justify-center hover:bg-destructive hover:text-white transition-all active:scale-95 group"
          title="Close to Tray"
        >
          <X className="h-4 w-4 text-muted-foreground/80 group-hover:text-white" />
        </button>
      </div>
    </div>
  );
}
