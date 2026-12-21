'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { ImageManager } from '@/lib/image-manager';
import { cn } from '@/lib/utils';
import { ImageOff } from 'lucide-react';
import Image from 'next/image';

interface CachedImageProps extends React.ImgHTMLAttributes<HTMLImageElement> {
  fallback?: React.ReactNode;
}

/**
 * Resilient product & media image component across Web and Tauri Desktop.
 *
 * - On Web browsers: uses Next.js `<Image />` for optimization first, and if the
 *   image proxy ever fails (e.g. hotlink block, timeout, SVG/AVIF edge case, or
 *   rate limit on repeat navigation), seamlessly falls back to a direct `<img />`
 *   before showing the placeholder.
 * - On Tauri Desktop: detects Tauri synchronously without `<Image>` -> `<img>`
 *   swap flicker, relies on the WebView's native HTTP disk cache (keeping CSP
 *   100% compliant), and never marks URLs permanently broken on route-change aborts.
 */
export function CachedImage({ src, className, alt, fallback, ...props }: CachedImageProps) {
  const sanitizedSrc: string | undefined =
    typeof src === 'string'
      ? (!src.startsWith('data:') && !src.startsWith('blob:') && src.includes(',')
          ? src.split(',')[0].trim()
          : src)
      : undefined;

  // On SSR and standard web browsers this is `false` on both server and client
  // (zero hydration mismatch). Inside the static Tauri desktop shell it is `true`
  // immediately on first render (zero `<Image>` -> `<img>` remount flicker).
  const [isTauri] = useState<boolean>(
    () => typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__),
  );

  const [bypassNextImage, setBypassNextImage] = useState(false);
  const [error, setError] = useState(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!sanitizedSrc) {
      setError(true);
      return;
    }

    if (sanitizedSrc.startsWith('http') && ImageManager.isKnownUnreachable(sanitizedSrc)) {
      setError(true);
      return;
    }

    setError(false);
    setBypassNextImage(false);
  }, [sanitizedSrc]);

  const handleNextImageError = useCallback(() => {
    if (!isMountedRef.current) return;
    // Before giving up, fall back from `/_next/image` optimizer to direct `<img>`.
    setBypassNextImage(true);
  }, []);

  const handleDirectImgLoad = useCallback(() => {
    if (!isMountedRef.current) return;
    if (typeof sanitizedSrc === 'string' && sanitizedSrc.startsWith('http')) {
      ImageManager.markReachable(sanitizedSrc);
    }
  }, [sanitizedSrc]);

  const handleDirectImgError = useCallback(() => {
    if (!isMountedRef.current) return;
    setError(true);
    if (typeof sanitizedSrc === 'string' && sanitizedSrc.startsWith('http')) {
      ImageManager.markUnreachable(sanitizedSrc);
    }
  }, [sanitizedSrc]);

  if (!sanitizedSrc || error) {
    return (
      <div className={cn("flex items-center justify-center bg-muted rounded-lg w-full h-full", className)}>
        {fallback ?? <ImageOff className="h-5 w-5 text-muted-foreground/50" />}
      </div>
    );
  }

  // On Web browsers, prefer Next.js Image optimizer first; fall back to direct <img> if it fails.
  if (!isTauri && !bypassNextImage && sanitizedSrc.startsWith('http')) {
    return (
      <Image
        src={sanitizedSrc}
        alt={alt || ''}
        fill
        sizes={props.sizes || "(max-width: 768px) 100vw, 33vw"}
        className={cn("transition-opacity duration-300", className)}
        onLoad={handleDirectImgLoad}
        onError={handleNextImageError}
      />
    );
  }

  // Tauri Desktop, Data/Blob URIs, or direct-img fallback after Next Image failure
  return (
    // eslint-disable-next-line @next/next/no-img-element -- runtime image URL or Tauri desktop WebView image
    <img
      src={sanitizedSrc}
      className={cn("transition-opacity duration-300", className)}
      alt={alt || ''}
      loading={props.loading ?? 'lazy'}
      decoding={props.decoding ?? 'async'}
      referrerPolicy={props.referrerPolicy ?? 'no-referrer'}
      onLoad={handleDirectImgLoad}
      onError={handleDirectImgError}
      {...props}
    />
  );
}
