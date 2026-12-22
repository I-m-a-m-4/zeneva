'use client';

import type {
  KitchenOrder,
  RestaurantConfig,
  RestaurantModifierGroup,
  RestaurantOrderType,
  RestaurantTable,
} from '@/types';
import { safeToDate } from '@/lib/utils';

export const DEFAULT_RESTAURANT_CONFIG: Required<RestaurantConfig> = {
  tables: [],
  modifierGroups: [],
  autoSendOnCheckout: true,
  kdsSoundEnabled: true,
};

export function normalizeRestaurantConfig(raw?: RestaurantConfig | null): Required<RestaurantConfig> {
  return {
    tables: Array.isArray(raw?.tables) ? raw.tables : [],
    modifierGroups: Array.isArray(raw?.modifierGroups) ? raw.modifierGroups : [],
    autoSendOnCheckout: raw?.autoSendOnCheckout ?? true,
    kdsSoundEnabled: raw?.kdsSoundEnabled ?? true,
  };
}

export function createStarterTables(): RestaurantTable[] {
  return [
    { id: 'tbl-1', name: 'Table 1', section: 'Main Hall', capacity: 2, status: 'available' },
    { id: 'tbl-2', name: 'Table 2', section: 'Main Hall', capacity: 4, status: 'available' },
    { id: 'tbl-3', name: 'Table 3', section: 'Main Hall', capacity: 4, status: 'available' },
    { id: 'tbl-4', name: 'Table 4', section: 'Main Hall', capacity: 6, status: 'available' },
    { id: 'tbl-5', name: 'VIP 1', section: 'VIP Lounge', capacity: 6, status: 'available' },
    { id: 'tbl-6', name: 'Patio 1', section: 'Outdoor', capacity: 4, status: 'available' },
  ];
}

export function createStarterModifierGroups(): RestaurantModifierGroup[] {
  return [
    {
      id: 'mod-spice',
      name: 'Spice Level',
      required: false,
      multiSelect: false,
      applicableCategories: [],
      options: [
        { id: 'opt-mild', name: 'Mild', priceDelta: 0 },
        { id: 'opt-med', name: 'Medium Spice', priceDelta: 0 },
        { id: 'opt-hot', name: 'Extra Spicy', priceDelta: 0 },
      ],
    },
    {
      id: 'mod-extras',
      name: 'Add-ons & Extras',
      required: false,
      multiSelect: true,
      applicableCategories: [],
      options: [
        { id: 'opt-plantain', name: 'Extra Plantain', priceDelta: 500 },
        { id: 'opt-protein', name: 'Extra Protein', priceDelta: 1500 },
        { id: 'opt-takeaway-pack', name: 'Takeaway Pack', priceDelta: 300 },
      ],
    },
    {
      id: 'mod-prep',
      name: 'Preparation Notes',
      required: false,
      multiSelect: true,
      applicableCategories: [],
      options: [
        { id: 'opt-no-onion', name: 'No Onions', priceDelta: 0 },
        { id: 'opt-less-oil', name: 'Less Oil', priceDelta: 0 },
        { id: 'opt-chilled', name: 'Serve Chilled', priceDelta: 0 },
      ],
    },
  ];
}

export function generateTicketNumber(): string {
  const num = Math.floor(1000 + Math.random() * 9000);
  return `KOT-${num}`;
}

export function formatOrderTypeLabel(type: RestaurantOrderType): string {
  if (type === 'dine_in') return 'Dine-In';
  if (type === 'takeaway') return 'Takeaway';
  return 'Delivery';
}

export function getElapsedMinutes(createdAt: any, nowMs = Date.now()): number {
  const d = safeToDate(createdAt);
  if (!d || Number.isNaN(d.getTime())) return 0;
  return Math.max(0, Math.floor((nowMs - d.getTime()) / 60000));
}

export function formatElapsedClock(createdAt: any, nowMs = Date.now()): string {
  const d = safeToDate(createdAt);
  if (!d || Number.isNaN(d.getTime())) return '0m';
  const totalSec = Math.max(0, Math.floor((nowMs - d.getTime()) / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  if (mins >= 1) return `${mins}m ${String(secs).padStart(2, '0')}s`;
  return `${secs}s`;
}

/** Plays a crisp 2-tone kitchen service bell using Web Audio API (100% offline). */
export function playKitchenOrderBell(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const t = ctx.currentTime;
    const ring = (freq: number, start: number, dur: number, peak: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(peak, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    };
    ring(783.99, t, 0.22, 0.16); // G5
    ring(1046.5, t + 0.14, 0.34, 0.18); // C6
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 700);
  } catch {
    // Ignore autoplay restriction
  }
}

const KITCHEN_CACHE_PREFIX = 'zeneva_kitchen_orders_v1_';

export function readCachedKitchenOrders(businessId: string): KitchenOrder[] {
  if (typeof window === 'undefined' || !businessId) return [];
  try {
    const raw = localStorage.getItem(`${KITCHEN_CACHE_PREFIX}${businessId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function writeCachedKitchenOrders(businessId: string, orders: KitchenOrder[]): void {
  if (typeof window === 'undefined' || !businessId) return;
  try {
    localStorage.setItem(`${KITCHEN_CACHE_PREFIX}${businessId}`, JSON.stringify(orders.slice(0, 150)));
  } catch {
    // Ignore storage quota errors
  }
}

/** Pending table/order context handed off from `/kitchen` into `/sales/pos/select-products`. */
export const POS_RESTAURANT_CONTEXT_KEY = 'zeneva_pos_restaurant_ctx_v1';

export interface PosRestaurantContextDraft {
  orderType: RestaurantOrderType;
  tableId?: string | null;
  tableName?: string | null;
  serverId?: string | null;
  serverName?: string | null;
  kitchenOrderId?: string | null;
  notes?: string;
}

export function savePosRestaurantDraft(draft: PosRestaurantContextDraft | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!draft) {
      sessionStorage.removeItem(POS_RESTAURANT_CONTEXT_KEY);
    } else {
      sessionStorage.setItem(POS_RESTAURANT_CONTEXT_KEY, JSON.stringify(draft));
    }
  } catch {}
}

export function readPosRestaurantDraft(): PosRestaurantContextDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(POS_RESTAURANT_CONTEXT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as PosRestaurantContextDraft;
  } catch {
    return null;
  }
}
