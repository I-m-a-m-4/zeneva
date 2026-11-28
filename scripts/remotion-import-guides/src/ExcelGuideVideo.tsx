import React, { useEffect, useState } from 'react';
import {
  AbsoluteFill,
  continueRender,
  delayRender,
  interpolate,
  spring,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';

export interface GuideColumn {
  letter: string;
  label: string;
  required?: boolean;
  width: number;
  align?: 'left' | 'right' | 'center';
}

export interface GuideRow {
  rowNumber: number;
  cells: string[];
  highlightGroup?: boolean;
  statusTone?: 'paid' | 'unpaid' | 'pending' | 'neutral';
}

export interface ExcelGuideProps {
  id: string;
  fileName: string;
  sheetTab: string;
  headline: string;
  subheadline: string;
  groupCalloutTitle: string;
  groupCalloutDetail: string;
  columns: GuideColumn[];
  rows: GuideRow[];
  formulaPreview: string;
}

/** Zeneva brand palette — Warm Linen, Midnight Slate, Tangerine Orange. */
const COLORS = {
  linen: '#FAF8F5',
  surface: '#FFFFFF',
  surfaceMuted: '#F5F3EF',
  slate950: '#090D16',
  slate900: '#0F172A',
  slate800: '#1E293B',
  slate600: '#475569',
  slate500: '#64748B',
  slate400: '#94A3B8',
  border: '#E5E1D8',
  borderStrong: '#D6D0C4',
  orange: '#F47125',
  orangeDeep: '#EA580C',
  orangeBright: '#FB923C',
  orangeSoft: '#FFF7ED',
  orangeTint: '#FFEDD5',
  orangeBorder: '#FDBA74',
  emeraldText: '#047857',
  emeraldBg: '#ECFDF5',
  amberText: '#B45309',
  amberBg: '#FEF3C7',
  roseText: '#BE123C',
  roseBg: '#FFF1F2',
};

const DISPLAY_FONT = '"Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, sans-serif';
const BODY_FONT = '"DM Sans", -apple-system, BlinkMacSystemFont, sans-serif';
const MONO_FONT = '"JetBrains Mono", ui-monospace, SFMono-Regular, monospace';

const GOOGLE_FONTS_HREF =
  'https://fonts.googleapis.com/css2?family=DM+Sans:wght@500;600;700&family=JetBrains+Mono:wght@500;600;700&family=Plus+Jakarta+Sans:wght@600;700;800&display=swap';

/** Exact Zeneva ring-and-crescent SVG glyph (from src/components/ai-insights/zen-mark.tsx). */
const ZenevaLogoMark: React.FC<{ size?: number }> = ({ size = 24 }) => (
  <svg width={size} height={size} viewBox="42 47 116 116" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="zeneva-orange-grad" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stopColor="#FF9A44" />
        <stop offset="100%" stopColor="#EA580C" />
      </linearGradient>
    </defs>
    <path
      d="M 100 55 A 35 35 0 1 0 100 125 A 35 35 0 1 0 100 55 Z M 100 63 A 27 27 0 1 1 100 117 A 27 27 0 1 1 100 63 Z"
      fill="url(#zeneva-orange-grad)"
    />
    <path
      d="M 60 127 Q 100 154 140 127 Q 100 142 60 127 Z"
      fill="url(#zeneva-orange-grad)"
    />
  </svg>
);

let fontsLoadedOnce = false;

function useZenevaFonts() {
  const [handle] = useState(() => (fontsLoadedOnce ? null : delayRender('Loading Zeneva fonts')));

  useEffect(() => {
    if (fontsLoadedOnce || handle === null) return;

    let cancelled = false;
    const finish = () => {
      if (cancelled) return;
      fontsLoadedOnce = true;
      continueRender(handle);
    };

    const existing = document.querySelector(`link[href="${GOOGLE_FONTS_HREF}"]`);
    if (!existing) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = GOOGLE_FONTS_HREF;
      document.head.appendChild(link);
    }

    const timeout = window.setTimeout(finish, 4000);
    if (document.fonts && document.fonts.ready) {
      Promise.all([
        document.fonts.load('800 24px "Plus Jakarta Sans"').catch(() => {}),
        document.fonts.load('700 15px "DM Sans"').catch(() => {}),
        document.fonts.load('600 14px "JetBrains Mono"').catch(() => {}),
      ])
        .then(() => document.fonts.ready)
        .finally(() => {
          window.clearTimeout(timeout);
          finish();
        });
    } else {
      window.clearTimeout(timeout);
      finish();
    }

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [handle]);
}

export const ExcelGuideVideo: React.FC<ExcelGuideProps> = ({
  fileName,
  sheetTab,
  headline,
  subheadline,
  groupCalloutTitle,
  groupCalloutDetail,
  columns,
  rows,
  formulaPreview,
}) => {
  useZenevaFonts();

  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  // Timeline (300 frames = 10s at 30fps):
  //   0..18    Card glides in cleanly
  //  14..64    Orderly column headers spring in left -> right
  //  66..164   Rows populate smoothly with Zeneva orange active-cell box + corner fill handle
  // 150..192   Grouping highlight & left orange rail lock onto grouped rows
  // 194..252   Luminous Zeneva Orange Auto-Map beam sweeps across columns -> Mapped ✓ badges
  // 252..300   Crisp hold with "Ready to Drop" glow before seamless loop

  const windowEnter = spring({
    frame,
    fps,
    config: { damping: 18, stiffness: 150 },
  });
  const windowY = interpolate(windowEnter, [0, 1], [18, 0]);
  const windowOpacity = interpolate(frame, [0, 10], [0, 1], { extrapolateRight: 'clamp' });

  const scanProgress = interpolate(frame, [194, 248], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const isScanning = frame >= 194 && frame <= 252;
  const scanComplete = frame >= 246;

  // Active Excel cell cursor walks smoothly across rows 0..3
  const activeRowFloat = interpolate(frame, [66, 160], [0, rows.length - 0.01], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const activeRowIdx = frame >= 66 && frame < 190 ? Math.floor(activeRowFloat) : -1;
  const activeColIdx =
    activeRowIdx >= 0
      ? Math.min(
          columns.length - 1,
          Math.floor((activeRowFloat - activeRowIdx) * columns.length),
        )
      : -1;

  const readyPulse = spring({
    frame: Math.max(0, frame - 246),
    fps,
    config: { damping: 14, stiffness: 170 },
  });

  const activePhase = frame < 66 ? 1 : frame < 194 ? 2 : 3;

  const activeCellLabel =
    activeRowIdx >= 0 && activeColIdx >= 0
      ? `${columns[activeColIdx].letter}${rows[activeRowIdx].rowNumber}`
      : 'A1';
  const activeFormulaText =
    activeRowIdx >= 0 && activeColIdx >= 0
      ? rows[activeRowIdx].cells[activeColIdx] || ''
      : formulaPreview;

  const totalColWeight = columns.reduce((sum, c) => sum + c.width, 0);

  return (
    <AbsoluteFill
      style={{
        backgroundColor: COLORS.linen,
        backgroundImage:
          'radial-gradient(rgba(15, 23, 42, 0.055) 1px, transparent 1px)',
        backgroundSize: '20px 20px',
        fontFamily: BODY_FONT,
        padding: '20px 26px 20px 26px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        overflow: 'hidden',
      }}
    >
      {/* Warm Zeneva tangerine ambient glow */}
      <div
        style={{
          position: 'absolute',
          top: -120,
          right: -80,
          width: 420,
          height: 420,
          borderRadius: '50%',
          background:
            'radial-gradient(circle, rgba(244,113,37,0.16) 0%, rgba(244,113,37,0) 68%)',
          pointerEvents: 'none',
        }}
      />
      <div
        style={{
          position: 'absolute',
          bottom: -140,
          left: -90,
          width: 380,
          height: 380,
          borderRadius: '50%',
          background:
            'radial-gradient(circle, rgba(251,146,60,0.12) 0%, rgba(251,146,60,0) 68%)',
          pointerEvents: 'none',
        }}
      />

      {/* ── Top Branded Header Bar ── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 14,
          zIndex: 2,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 12,
              backgroundColor: '#FFFFFF',
              border: `1.5px solid ${COLORS.orangeBorder}`,
              boxShadow: '0 6px 16px rgba(244,113,37,0.16)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              flexShrink: 0,
            }}
          >
            <ZenevaLogoMark size={26} />
          </div>
          <div>
            <div
              style={{
                fontFamily: DISPLAY_FONT,
                fontSize: 22,
                fontWeight: 800,
                color: COLORS.slate900,
                letterSpacing: '-0.025em',
                lineHeight: 1.15,
              }}
            >
              {headline}
            </div>
            <div
              style={{
                fontSize: 13.5,
                color: COLORS.slate500,
                marginTop: 2,
                fontWeight: 500,
              }}
            >
              {subheadline}
            </div>
          </div>
        </div>

        {/* 3-Step Branded Progress Pill */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 4,
            backgroundColor: '#FFFFFF',
            border: `1.5px solid ${COLORS.border}`,
            borderRadius: 999,
            padding: 4,
            boxShadow: '0 4px 14px rgba(15,23,42,0.06)',
          }}
        >
          {[
            { step: 1, label: 'Columns' },
            { step: 2, label: 'Rows' },
            { step: 3, label: 'Auto-Map' },
          ].map((item) => {
            const isCurrent = activePhase === item.step;
            const isDone = activePhase > item.step || (item.step === 3 && scanComplete);
            return (
              <div
                key={item.step}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '5px 12px',
                  borderRadius: 999,
                  backgroundColor: isCurrent
                    ? COLORS.orange
                    : isDone
                      ? COLORS.orangeSoft
                      : 'transparent',
                  color: isCurrent
                    ? '#FFFFFF'
                    : isDone
                      ? COLORS.orangeDeep
                      : COLORS.slate500,
                  fontFamily: DISPLAY_FONT,
                  fontSize: 12.5,
                  fontWeight: 700,
                }}
              >
                <span
                  style={{
                    fontFamily: MONO_FONT,
                    fontSize: 11,
                    fontWeight: 700,
                    opacity: isCurrent ? 1 : 0.85,
                  }}
                >
                  {isDone && !isCurrent ? '✓' : item.step}
                </span>
                <span>{item.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── Main Elevated Spreadsheet Window (Midnight Slate + Zeneva Orange) ── */}
      <div
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: COLORS.surface,
          borderRadius: 16,
          border: `1.5px solid ${COLORS.borderStrong}`,
          boxShadow:
            '0 22px 48px -12px rgba(15, 23, 42, 0.14), 0 4px 14px rgba(244, 113, 37, 0.06)',
          overflow: 'hidden',
          transform: `translateY(${windowY}px)`,
          opacity: windowOpacity,
          position: 'relative',
          zIndex: 2,
        }}
      >
        {/* Full-height Zeneva Orange Auto-Map Scanner Veil */}
        {isScanning && (
          <div
            style={{
              position: 'absolute',
              top: 40,
              bottom: 32,
              left: `${scanProgress * 100}%`,
              width: 3,
              backgroundColor: COLORS.orange,
              boxShadow: '0 0 28px 10px rgba(244, 113, 37, 0.42)',
              zIndex: 20,
              pointerEvents: 'none',
            }}
          />
        )}

        {/* Midnight Slate Window Chrome with Orange Brand Accent */}
        <div
          style={{
            height: 40,
            background: `linear-gradient(90deg, ${COLORS.slate900} 0%, #172033 100%)`,
            borderBottom: `2px solid ${COLORS.orange}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 16px',
            color: '#FFFFFF',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
            <div style={{ display: 'flex', gap: 6 }}>
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#F87171' }} />
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#FBBF24' }} />
              <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#FB923C' }} />
            </div>
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7,
                marginLeft: 4,
              }}
            >
              <span
                style={{
                  width: 20,
                  height: 20,
                  borderRadius: 6,
                  background: `linear-gradient(135deg, ${COLORS.orangeBright}, ${COLORS.orangeDeep})`,
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontFamily: DISPLAY_FONT,
                  fontSize: 11,
                  fontWeight: 800,
                  color: '#FFFFFF',
                }}
              >
                X
              </span>
              <span
                style={{
                  fontFamily: DISPLAY_FONT,
                  fontSize: 13.5,
                  fontWeight: 700,
                  letterSpacing: '-0.01em',
                }}
              >
                {fileName}
              </span>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span
              style={{
                fontSize: 11.5,
                fontWeight: 600,
                color: '#CBD5E1',
                fontFamily: BODY_FONT,
              }}
            >
              .xlsx · .csv
            </span>
            <span
              style={{
                fontSize: 11.5,
                fontWeight: 700,
                color: '#FFEDD5',
                backgroundColor: 'rgba(244, 113, 37, 0.24)',
                border: '1px solid rgba(251, 146, 60, 0.45)',
                padding: '3px 10px',
                borderRadius: 999,
                fontFamily: DISPLAY_FONT,
              }}
            >
              Zeneva Format
            </span>
          </div>
        </div>

        {/* Formula Bar */}
        <div
          style={{
            height: 36,
            backgroundColor: COLORS.surfaceMuted,
            borderBottom: `1px solid ${COLORS.border}`,
            display: 'flex',
            alignItems: 'center',
            padding: '0 14px',
            gap: 10,
          }}
        >
          <div
            style={{
              minWidth: 54,
              textAlign: 'center',
              fontFamily: MONO_FONT,
              fontWeight: 700,
              color: COLORS.orangeDeep,
              backgroundColor: COLORS.orangeSoft,
              border: `1.5px solid ${COLORS.orangeBorder}`,
              borderRadius: 7,
              padding: '2px 8px',
              fontSize: 12.5,
            }}
          >
            {activeCellLabel}
          </div>
          <span
            style={{
              fontFamily: 'Georgia, serif',
              fontStyle: 'italic',
              fontWeight: 700,
              color: COLORS.slate400,
              fontSize: 15,
            }}
          >
            fx
          </span>
          <div
            style={{
              flex: 1,
              backgroundColor: '#FFFFFF',
              border: `1px solid ${COLORS.border}`,
              borderRadius: 7,
              padding: '4px 12px',
              color: COLORS.slate800,
              fontFamily: MONO_FONT,
              fontSize: 12.5,
              fontWeight: 500,
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
            }}
          >
            {activeFormulaText}
          </div>
        </div>

        {/* Column Letters Strip (A, B, C...) */}
        <div
          style={{
            display: 'flex',
            backgroundColor: '#F3F1EC',
            borderBottom: `1px solid ${COLORS.borderStrong}`,
            height: 28,
            alignItems: 'center',
          }}
        >
          <div
            style={{
              width: 44,
              height: '100%',
              borderRight: `1px solid ${COLORS.borderStrong}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: MONO_FONT,
              fontSize: 11.5,
              color: COLORS.slate400,
              fontWeight: 700,
            }}
          >
            #
          </div>
          {columns.map((col, idx) => {
            const pct = `${(col.width / totalColWeight) * 100}%`;
            const isHighlighted = activeColIdx === idx;
            return (
              <div
                key={col.letter}
                style={{
                  width: pct,
                  height: '100%',
                  borderRight: idx < columns.length - 1 ? `1px solid ${COLORS.border}` : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontFamily: MONO_FONT,
                  fontSize: 12.5,
                  fontWeight: 700,
                  color: isHighlighted ? COLORS.orangeDeep : COLORS.slate500,
                  backgroundColor: isHighlighted ? COLORS.orangeTint : 'transparent',
                  boxShadow: isHighlighted ? `inset 0 -2.5px 0 ${COLORS.orange}` : 'none',
                }}
              >
                {col.letter}
              </div>
            );
          })}
        </div>

        {/* Row 1: Bold Orderly Column Headers */}
        <div
          style={{
            display: 'flex',
            backgroundColor: '#FFFFFF',
            borderBottom: `2px solid ${COLORS.borderStrong}`,
            minHeight: 62,
          }}
        >
          <div
            style={{
              width: 44,
              borderRight: `1px solid ${COLORS.borderStrong}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontFamily: MONO_FONT,
              fontSize: 12.5,
              fontWeight: 700,
              color: COLORS.slate500,
              backgroundColor: '#F3F1EC',
            }}
          >
            1
          </div>

          {columns.map((col, idx) => {
            const pct = `${(col.width / totalColWeight) * 100}%`;
            const enter = spring({
              frame: Math.max(0, frame - (14 + idx * 5)),
              fps,
              config: { damping: 16, stiffness: 175 },
            });
            const colThreshold = (idx + 0.45) / columns.length;
            const isMapped = frame >= 194 && scanProgress >= colThreshold;
            const mapPop = spring({
              frame: Math.max(0, frame - Math.round(194 + colThreshold * 54)),
              fps,
              config: { damping: 13, stiffness: 190 },
            });

            return (
              <div
                key={col.letter}
                style={{
                  width: pct,
                  borderRight: idx < columns.length - 1 ? `1px solid ${COLORS.border}` : 'none',
                  padding: '8px 10px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'center',
                  gap: 4,
                  backgroundColor: isMapped
                    ? COLORS.orangeSoft
                    : col.required
                      ? '#FFFBF7'
                      : '#FFFFFF',
                  opacity: interpolate(enter, [0, 1], [0, 1]),
                  transform: `translateY(${interpolate(enter, [0, 1], [-8, 0])}px)`,
                }}
              >
                <div
                  style={{
                    fontFamily: DISPLAY_FONT,
                    fontSize: 14.5,
                    fontWeight: 800,
                    color: COLORS.slate900,
                    letterSpacing: '-0.015em',
                    whiteSpace: 'nowrap',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                  }}
                >
                  {col.label}
                </div>
                <div>
                  {isMapped ? (
                    <span
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontFamily: DISPLAY_FONT,
                        fontSize: 10.5,
                        fontWeight: 800,
                        color: '#FFFFFF',
                        background: `linear-gradient(90deg, ${COLORS.orange}, ${COLORS.orangeDeep})`,
                        borderRadius: 999,
                        padding: '2px 8px',
                        transform: `scale(${interpolate(mapPop, [0, 1], [0.78, 1])})`,
                      }}
                    >
                      ✓ Mapped
                    </span>
                  ) : (
                    <span
                      style={{
                        display: 'inline-flex',
                        fontFamily: DISPLAY_FONT,
                        fontSize: 10.5,
                        fontWeight: 700,
                        color: col.required ? COLORS.orangeDeep : COLORS.slate500,
                        backgroundColor: col.required ? COLORS.orangeTint : '#F1F5F9',
                        borderRadius: 999,
                        padding: '2px 8px',
                      }}
                    >
                      {col.required ? 'Key' : 'Optional'}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Rows 2..5: High-Legibility Data Rows */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
          {rows.map((row, rIdx) => {
            const rowStartFrame = 64 + rIdx * 22;
            const rowEnter = spring({
              frame: Math.max(0, frame - rowStartFrame),
              fps,
              config: { damping: 18, stiffness: 155 },
            });
            const rowOpacity = interpolate(rowEnter, [0, 1], [0, 1]);
            const rowTranslate = interpolate(rowEnter, [0, 1], [10, 0]);
            const showGroupHighlight = row.highlightGroup && frame >= 148;

            return (
              <div
                key={row.rowNumber}
                style={{
                  display: 'flex',
                  flex: 1,
                  minHeight: 54,
                  borderBottom: rIdx < rows.length - 1 ? `1px solid ${COLORS.border}` : 'none',
                  backgroundColor: showGroupHighlight
                    ? COLORS.orangeSoft
                    : rIdx % 2 === 1
                      ? '#FCFBF9'
                      : '#FFFFFF',
                  opacity: rowOpacity,
                  transform: `translateY(${rowTranslate}px)`,
                  position: 'relative',
                }}
              >
                {/* Left Zeneva orange grouping rail */}
                {showGroupHighlight && (
                  <div
                    style={{
                      position: 'absolute',
                      left: 0,
                      top: 0,
                      bottom: 0,
                      width: 5,
                      backgroundColor: COLORS.orange,
                      zIndex: 5,
                    }}
                  />
                )}

                <div
                  style={{
                    width: 44,
                    borderRight: `1px solid ${COLORS.borderStrong}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontFamily: MONO_FONT,
                    fontSize: 12.5,
                    fontWeight: 700,
                    color: activeRowIdx === rIdx ? COLORS.orangeDeep : COLORS.slate500,
                    backgroundColor: activeRowIdx === rIdx ? COLORS.orangeTint : '#F3F1EC',
                  }}
                >
                  {row.rowNumber}
                </div>

                {row.cells.map((cellVal, cIdx) => {
                  const col = columns[cIdx];
                  const pct = `${(col.width / totalColWeight) * 100}%`;
                  const isActiveCell = activeRowIdx === rIdx && activeColIdx === cIdx;
                  const isStatusCol =
                    col.label.toLowerCase().includes('status') && cellVal.trim().length > 0;
                  const isRefCol = cIdx === 0 && showGroupHighlight;

                  let badgeStyle: React.CSSProperties | null = null;
                  if (isStatusCol) {
                    const lower = cellVal.toLowerCase();
                    if (lower === 'paid' || lower === 'completed') {
                      badgeStyle = {
                        backgroundColor: COLORS.emeraldBg,
                        color: COLORS.emeraldText,
                        border: '1px solid #A7F3D0',
                      };
                    } else if (lower === 'unpaid' || lower === 'overdue') {
                      badgeStyle = {
                        backgroundColor: COLORS.roseBg,
                        color: COLORS.roseText,
                        border: '1px solid #FECDD3',
                      };
                    } else {
                      badgeStyle = {
                        backgroundColor: COLORS.amberBg,
                        color: COLORS.amberText,
                        border: '1px solid #FDE68A',
                      };
                    }
                  }

                  const isMonoCell = col.align === 'right' || cIdx === 0;

                  return (
                    <div
                      key={`${row.rowNumber}-${cIdx}`}
                      style={{
                        width: pct,
                        borderRight: cIdx < columns.length - 1 ? `1px solid #F1EFEA` : 'none',
                        padding: '0 10px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent:
                          col.align === 'right'
                            ? 'flex-end'
                            : col.align === 'center'
                              ? 'center'
                              : 'flex-start',
                        fontSize: isMonoCell ? 13.5 : 14.5,
                        fontWeight: isRefCol || col.align === 'right' ? 700 : 600,
                        fontFamily: isMonoCell ? MONO_FONT : BODY_FONT,
                        fontVariantNumeric: 'tabular-nums',
                        color: isRefCol ? COLORS.orangeDeep : COLORS.slate800,
                        backgroundColor: isActiveCell ? 'rgba(244, 113, 37, 0.08)' : 'transparent',
                        boxShadow: isActiveCell
                          ? `inset 0 0 0 2.5px ${COLORS.orange}`
                          : 'none',
                        position: 'relative',
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                      }}
                    >
                      {/* Authentic Excel bottom-right drag handle in Zeneva orange */}
                      {isActiveCell && (
                        <span
                          style={{
                            position: 'absolute',
                            right: 0,
                            bottom: 0,
                            width: 8,
                            height: 8,
                            backgroundColor: COLORS.orange,
                            border: '1.5px solid #FFFFFF',
                          }}
                        />
                      )}

                      {badgeStyle ? (
                        <span
                          style={{
                            ...badgeStyle,
                            padding: '3px 10px',
                            borderRadius: 999,
                            fontSize: 12,
                            fontWeight: 700,
                            fontFamily: DISPLAY_FONT,
                          }}
                        >
                          {cellVal}
                        </span>
                      ) : isRefCol ? (
                        <span
                          style={{
                            backgroundColor: COLORS.orangeTint,
                            color: COLORS.orangeDeep,
                            border: `1px solid ${COLORS.orangeBorder}`,
                            padding: '2px 8px',
                            borderRadius: 6,
                            fontSize: 13,
                            fontWeight: 700,
                            fontFamily: MONO_FONT,
                          }}
                        >
                          {cellVal}
                        </span>
                      ) : (
                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {cellVal}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* Bottom Sheet Tab Bar */}
        <div
          style={{
            height: 34,
            backgroundColor: COLORS.surfaceMuted,
            borderTop: `1px solid ${COLORS.border}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 16px',
            fontSize: 12.5,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, height: '100%' }}>
            <div
              style={{
                backgroundColor: '#FFFFFF',
                color: COLORS.orangeDeep,
                fontFamily: DISPLAY_FONT,
                fontWeight: 800,
                padding: '4px 16px',
                borderTopLeftRadius: 8,
                borderTopRightRadius: 8,
                borderBottom: `3px solid ${COLORS.orange}`,
                marginTop: 2,
              }}
            >
              {sheetTab}
            </div>
            <span style={{ color: COLORS.slate400, padding: '0 6px', fontWeight: 700, fontSize: 15 }}>
              +
            </span>
          </div>
          <span
            style={{
              color: COLORS.slate500,
              fontSize: 12,
              fontWeight: 600,
              fontFamily: BODY_FONT,
            }}
          >
            Clean left → right order · Custom column names also auto-map
          </span>
        </div>
      </div>

      {/* ── Balanced Full-Width Bottom Branded Callout Dock ── */}
      <div
        style={{
          marginTop: 14,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 14,
          zIndex: 2,
        }}
      >
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            backgroundColor: '#FFFFFF',
            border: `1.5px dashed ${COLORS.orangeBorder}`,
            borderRadius: 13,
            padding: '10px 16px',
            boxShadow: '0 4px 14px rgba(15, 23, 42, 0.04)',
          }}
        >
          <div
            style={{
              width: 32,
              height: 32,
              borderRadius: 9,
              background: `linear-gradient(135deg, ${COLORS.orangeBright}, ${COLORS.orangeDeep})`,
              color: '#FFFFFF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 900,
              fontSize: 15,
              flexShrink: 0,
              boxShadow: '0 4px 10px rgba(244,113,37,0.28)',
            }}
          >
            ✦
          </div>
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                fontFamily: DISPLAY_FONT,
                fontSize: 14,
                fontWeight: 800,
                color: COLORS.slate900,
                letterSpacing: '-0.01em',
              }}
            >
              {groupCalloutTitle}
            </div>
            <div
              style={{
                fontSize: 12.5,
                color: COLORS.slate600,
                marginTop: 1,
                fontWeight: 500,
              }}
            >
              {groupCalloutDetail}
            </div>
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            backgroundColor: COLORS.slate900,
            color: '#FFFFFF',
            borderRadius: 13,
            padding: '11px 18px',
            border: `1.5px solid ${scanComplete ? COLORS.orange : '#1E293B'}`,
            boxShadow: scanComplete
              ? '0 10px 24px rgba(244, 113, 37, 0.28)'
              : '0 8px 20px rgba(15, 23, 42, 0.14)',
            transform: `scale(${scanComplete ? interpolate(readyPulse, [0, 1], [0.96, 1]) : 1})`,
            flexShrink: 0,
          }}
        >
          <span
            style={{
              width: 26,
              height: 26,
              borderRadius: '50%',
              background: `linear-gradient(135deg, ${COLORS.orangeBright}, ${COLORS.orangeDeep})`,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: 13.5,
              fontWeight: 900,
              color: '#FFFFFF',
            }}
          >
            ✓
          </span>
          <div>
            <div
              style={{
                fontFamily: DISPLAY_FONT,
                fontSize: 13.5,
                fontWeight: 800,
                letterSpacing: '-0.01em',
              }}
            >
              {scanComplete ? 'Ready to Upload' : 'Drop into Zeneva'}
            </div>
            <div style={{ fontSize: 11.5, color: '#CBD5E1', fontWeight: 500 }}>
              Free · Unlimited rows
            </div>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};
