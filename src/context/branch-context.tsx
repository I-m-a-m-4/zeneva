'use client';

import React, { createContext, useContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { collection, query, where, getDocs, orderBy, getDoc, doc, type QuerySnapshot, type DocumentSnapshot, type DocumentData } from 'firebase/firestore';
import { useFirestore, useUser } from '@/firebase';
import { withFirestoreRetry, isOfflineError } from '@/firebase/retry';
import { safeSetLocalStorage } from '@/lib/storage-hygiene';
import {
  branchCacheKeys,
  getLockedBranchId,
  resolveActiveBranchId,
} from '@/lib/branches';
import type { Branch } from '@/types';

interface BranchContextType {
  activeBranchId: string;
  setActiveBranchId: (id: string) => void;
  branches: Branch[];
  isLoadingBranches: boolean;
  isMultiBranchEnabled: boolean;
  lockedBranchId: string | null;
  canSwitchBranches: boolean;
  refreshBranches: () => void;
  addBranchOptimistic: (branch: Branch) => void;
  updateBranchOptimistic: (id: string, patch: Partial<Pick<Branch, 'name' | 'address' | 'isActive'>>) => void;
  removeBranchOptimistic: (id: string) => void;
}

const BranchContext = createContext<BranchContextType | undefined>(undefined);

function getTargetUserId(uid: string | undefined | null): string | null {
  if (typeof window !== 'undefined') {
    const impersonatedId = sessionStorage.getItem('zeneva_impersonated_user_id');
    if (impersonatedId) return impersonatedId;
  }
  return uid || null;
}

export function BranchProvider({ children }: { children: ReactNode }) {
  const { user } = useUser();
  const firestore = useFirestore();

  const [activeBranchId, setActiveBranchId] = useState<string>('all');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [isLoadingBranches, setIsLoadingBranches] = useState(true);
  const [lockedBranchId, setLockedBranchId] = useState<string | null>(null);
  const [impersonationTrigger, setImpersonationTrigger] = useState(0);
  const [manualRefreshTrigger, setManualRefreshTrigger] = useState(0);
  const lastLoadedUserIdRef = React.useRef<string | null>(null);
  const activeBusinessIdRef = React.useRef<string | null>(null);

  // Branches gate every other screen, and the effect below only re-runs when the
  // user changes. If the load dies because Firestore had not connected yet, it
  // would never be retried and the app would sit empty for the whole session —
  // so remember that and try again as soon as the network comes back.
  const loadFailedOfflineRef = React.useRef(false);
  const [connectivityRetry, setConnectivityRetry] = useState(0);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const retryIfStalled = () => {
      if (!loadFailedOfflineRef.current) return;
      loadFailedOfflineRef.current = false;
      setConnectivityRetry((n) => n + 1);
    };
    window.addEventListener('online', retryIfStalled);
    const interval = setInterval(retryIfStalled, 15000);
    return () => {
      window.removeEventListener('online', retryIfStalled);
      clearInterval(interval);
    };
  }, []);

  useEffect(() => {
    const handleImpersonationChange = () => {
      setImpersonationTrigger((prev) => prev + 1);
    };
    window.addEventListener('zeneva_impersonation_change', handleImpersonationChange);

    const interval = setInterval(() => {
      const targetUserId = getTargetUserId(user?.uid);
      if (lastLoadedUserIdRef.current !== targetUserId) {
        setImpersonationTrigger((prev) => prev + 1);
      }
    }, 1500);

    return () => {
      window.removeEventListener('zeneva_impersonation_change', handleImpersonationChange);
      clearInterval(interval);
    };
  }, [user]);

  useEffect(() => {
    if (!user || !firestore) {
      setBranches([]);
      setLockedBranchId(null);
      setActiveBranchId('all');
      setIsLoadingBranches(false);
      return;
    }

    let cancelled = false;
    const targetUserId = getTargetUserId(user.uid) || user.uid;
    lastLoadedUserIdRef.current = targetUserId;
    const keys = branchCacheKeys(targetUserId);

    // Hydrate immediately from per-user scoped cache (never cross-tenant global keys)
    let hydratedBranches: Branch[] = [];
    let hydratedStoredActive: string | null = null;
    let hydratedLockedBranch: string | null = null;

    if (typeof window !== 'undefined') {
      hydratedStoredActive = localStorage.getItem(keys.activeBranch);
      const cachedRole = localStorage.getItem(keys.userRole);
      const cachedUserBranch = localStorage.getItem(keys.userBranchId);
      hydratedLockedBranch = getLockedBranchId(
        { id: targetUserId, role: cachedRole, branchId: cachedUserBranch },
        null,
      );
      if (hydratedLockedBranch) {
        setLockedBranchId(hydratedLockedBranch);
        setActiveBranchId(hydratedLockedBranch);
      } else if (hydratedStoredActive) {
        setActiveBranchId(hydratedStoredActive);
      }

      const cachedBranchesStr = localStorage.getItem(keys.branches);
      if (cachedBranchesStr) {
        try {
          const parsed = JSON.parse(cachedBranchesStr);
          if (Array.isArray(parsed) && parsed.length > 0) {
            hydratedBranches = parsed;
            setBranches(parsed);
            setIsLoadingBranches(false);
          }
        } catch (e) {
          console.error('Failed to parse cached branches', e);
        }
      }
    }

    const loadBranches = async () => {
      try {
        if (hydratedBranches.length === 0) {
          setIsLoadingBranches(true);
        }

        const cachedBusinessId = typeof window !== 'undefined' ? localStorage.getItem(keys.businessId) : null;
        let userRole = typeof window !== 'undefined' ? localStorage.getItem(keys.userRole) : null;
        let userBranchId = typeof window !== 'undefined' ? localStorage.getItem(keys.userBranchId) : null;

        const isValidId = (val: string | null | undefined): val is string =>
          Boolean(val && val !== 'undefined' && val !== 'null' && val !== 'none' && val.trim() !== '');

        const userDocRef = doc(firestore, 'users', targetUserId);
        let userDocSnap: DocumentSnapshot<DocumentData>;
        let branchesSnap: QuerySnapshot<DocumentData> | null = null;
        let businessDocSnap: DocumentSnapshot<DocumentData> | null = null;
        let businessId: string | null = isValidId(cachedBusinessId) ? cachedBusinessId : null;

        // When `businessId` is already cached, fetch user profile, branches, and
        // business instance in ONE parallel round-trip (eliminating serial latency).
        if (businessId) {
          const branchesQuery = query(
            collection(firestore, 'branches'),
            where('businessId', '==', businessId),
            orderBy('createdAt', 'asc'),
          );
          const businessDocRef = doc(firestore, 'businessInstances', businessId);
          [userDocSnap, branchesSnap, businessDocSnap] = await Promise.all([
            withFirestoreRetry(() => getDoc(userDocRef), { label: 'BranchProvider user profile' }),
            withFirestoreRetry(() => getDocs(branchesQuery), { label: 'BranchProvider branches' }),
            withFirestoreRetry(() => getDoc(businessDocRef), { label: 'BranchProvider business instance' }).catch((err) => {
              console.error('Failed to fetch business info for primary branch sync', err);
              return null;
            }),
          ]);
        } else {
          userDocSnap = await withFirestoreRetry(() => getDoc(userDocRef), {
            label: 'BranchProvider user profile',
          });
        }
        if (cancelled) return;

        let authoritativeBusinessId = businessId;
        if (userDocSnap.exists()) {
          const uData = userDocSnap.data();
          if (isValidId(uData.businessId)) authoritativeBusinessId = uData.businessId;
          userRole = typeof uData.role === 'string' ? uData.role : null;
          userBranchId = typeof uData.branchId === 'string' ? uData.branchId : null;
          if (typeof window !== 'undefined') {
            if (userRole) safeSetLocalStorage(keys.userRole, userRole);
            else localStorage.removeItem(keys.userRole);
            if (userBranchId) safeSetLocalStorage(keys.userBranchId, userBranchId);
            else localStorage.removeItem(keys.userBranchId);
          }
        }

        if (!isValidId(authoritativeBusinessId)) {
          activeBusinessIdRef.current = null;
          setBranches([]);
          setLockedBranchId(null);
          setActiveBranchId('all');
          return;
        }

        const needsRefetchForAuthoritativeBusiness = !branchesSnap || authoritativeBusinessId !== businessId;
        businessId = authoritativeBusinessId;
        activeBusinessIdRef.current = businessId;
        if (typeof window !== 'undefined') {
          safeSetLocalStorage(keys.businessId, businessId);
        }

        if (needsRefetchForAuthoritativeBusiness) {
          const branchesQuery = query(
            collection(firestore, 'branches'),
            where('businessId', '==', businessId),
            orderBy('createdAt', 'asc'),
          );
          const businessDocRef = doc(firestore, 'businessInstances', businessId);
          [branchesSnap, businessDocSnap] = await Promise.all([
            withFirestoreRetry(() => getDocs(branchesQuery), { label: 'BranchProvider branches' }),
            withFirestoreRetry(() => getDoc(businessDocRef), { label: 'BranchProvider business instance' }).catch((err) => {
              console.error('Failed to fetch business info for primary branch sync', err);
              return null;
            }),
          ]);
          if (cancelled) return;
        }

        let fetchedBranches: Branch[] = branchesSnap
          ? branchesSnap.docs.map((d) => ({ id: d.id, ...d.data() } as Branch))
          : [];
        const bizData = businessDocSnap && businessDocSnap.exists() ? businessDocSnap.data() : null;

        let businessName = 'Main Store (Primary)';
        let businessAddress = '';
        if (bizData) {
          businessName = bizData.name || businessName;
          businessAddress = bizData.address || '';
          if (typeof window !== 'undefined') {
            safeSetLocalStorage(keys.businessName, businessName);
            safeSetLocalStorage(keys.businessAddress, businessAddress);
          }
        }

        // Compute authoritative branch lock using fresh user role/branchId + business.ownerId
        const resolvedLock = getLockedBranchId(
          { id: targetUserId, role: userRole, branchId: userBranchId },
          bizData ? { id: businessId, ownerId: bizData.ownerId } : null,
        );
        setLockedBranchId(resolvedLock);

        // Ensure a primary branch exists with ID = businessId
        const correctPrimary = fetchedBranches.find((b) => b.id === businessId && b.isPrimary);

        if (!correctPrimary) {
          try {
            const { setDoc, serverTimestamp } = await import('firebase/firestore');
            const primaryBranchRef = doc(firestore, 'branches', businessId);
            const newBranch = {
              businessId,
              name: businessName,
              address: businessAddress,
              isPrimary: true,
              isActive: true,
              createdAt: serverTimestamp(),
            };

            await setDoc(primaryBranchRef, newBranch);
            const createdBranch = {
              id: businessId,
              businessId,
              name: businessName,
              address: businessAddress,
              isPrimary: true,
              isActive: true,
              createdAt: new Date(),
            } as Branch;

            fetchedBranches = [createdBranch, ...fetchedBranches.filter((b) => b.id !== businessId)];
          } catch (createErr) {
            console.error('Failed to write primary branch', createErr);
          }
        } else if (correctPrimary.name !== businessName || correctPrimary.address !== businessAddress) {
          try {
            const { updateDoc } = await import('firebase/firestore');
            const primaryBranchRef = doc(firestore, 'branches', businessId);
            await updateDoc(primaryBranchRef, {
              name: businessName,
              address: businessAddress,
            });
            correctPrimary.name = businessName;
            correctPrimary.address = businessAddress;
          } catch (updateErr) {
            console.error('Failed to update primary branch name/address in sync with business', updateErr);
          }
        }

        // Clean up duplicate primary branches (whose ID !== businessId)
        const duplicates = fetchedBranches.filter((b) => b.isPrimary && b.id !== businessId);
        if (duplicates.length > 0) {
          try {
            const { deleteDoc } = await import('firebase/firestore');
            for (const dup of duplicates) {
              await deleteDoc(doc(firestore, 'branches', dup.id));
            }
            fetchedBranches = fetchedBranches.filter((b) => !duplicates.some((dup) => dup.id === b.id));
          } catch (delErr) {
            console.error('Failed to delete duplicate primary branches', delErr);
          }
        }

        if (cancelled) return;
        setBranches(fetchedBranches);
        if (typeof window !== 'undefined') {
          safeSetLocalStorage(keys.branches, JSON.stringify(fetchedBranches));
        }

        const storedNow = typeof window !== 'undefined' ? localStorage.getItem(keys.activeBranch) : null;
        const resolvedActive = resolveActiveBranchId({
          lockedBranchId: resolvedLock,
          storedBranchId: storedNow,
          branches: fetchedBranches,
          businessId,
        });
        setActiveBranchId(resolvedActive);
        if (typeof window !== 'undefined') {
          safeSetLocalStorage(keys.activeBranch, resolvedActive);
        }
      } catch (err: any) {
        if (cancelled) return;
        if (err?.code === 'permission-denied' || err?.message?.includes('Missing or insufficient permissions')) {
          setBranches([]);
          if (typeof window !== 'undefined') {
            localStorage.removeItem(keys.businessId);
            localStorage.removeItem(keys.branches);
          }
        } else {
          if (isOfflineError(err)) {
            loadFailedOfflineRef.current = true;
            console.warn('Failed to load branches: Firestore unreachable. Will retry when the connection settles.', err);
          } else {
            console.error('Failed to load branches', err);
          }
          // Offline fallback: read from the SAME per-user keys we write to
          if (typeof window !== 'undefined') {
            const cachedBranchesStr = localStorage.getItem(keys.branches);
            if (cachedBranchesStr) {
              try {
                const cachedBranches = JSON.parse(cachedBranchesStr);
                if (Array.isArray(cachedBranches) && cachedBranches.length > 0) {
                  setBranches(cachedBranches);
                  return;
                }
              } catch {}
            }
            const cachedBusinessId = localStorage.getItem(keys.businessId);
            if (cachedBusinessId) {
              const fallbackBranch = {
                id: cachedBusinessId,
                businessId: cachedBusinessId,
                name: localStorage.getItem(keys.businessName) || 'Main Store (Primary)',
                address: localStorage.getItem(keys.businessAddress) || '',
                isPrimary: true,
                isActive: true,
                createdAt: new Date(),
              } as Branch;
              setBranches([fallbackBranch]);
            }
          }
        }
      } finally {
        if (!cancelled) {
          setIsLoadingBranches(false);
        }
      }
    };

    loadBranches();
    return () => {
      cancelled = true;
    };
  }, [user, firestore, impersonationTrigger, connectivityRetry, manualRefreshTrigger]);

  const persistBranchesForCurrentUser = useCallback((next: Branch[]) => {
    if (typeof window === 'undefined') return;
    const targetUserId = lastLoadedUserIdRef.current || getTargetUserId(user?.uid);
    if (!targetUserId) return;
    safeSetLocalStorage(branchCacheKeys(targetUserId).branches, JSON.stringify(next));
  }, [user?.uid]);

  const handleSetActiveBranch = useCallback((id: string) => {
    // Locked branch staff cannot switch away from their assigned branch.
    if (lockedBranchId && id !== lockedBranchId) {
      return;
    }
    setActiveBranchId(id);
    if (typeof window !== 'undefined') {
      const targetUserId = lastLoadedUserIdRef.current || getTargetUserId(user?.uid);
      if (targetUserId) {
        safeSetLocalStorage(branchCacheKeys(targetUserId).activeBranch, id);
      }
    }
  }, [lockedBranchId, user?.uid]);

  const refreshBranches = useCallback(() => {
    setManualRefreshTrigger((n) => n + 1);
  }, []);

  const addBranchOptimistic = useCallback((branch: Branch) => {
    setBranches((prev) => {
      const exists = prev.some((b) => b.id === branch.id);
      const next = exists
        ? prev.map((b) => (b.id === branch.id ? { ...b, ...branch } : b))
        : [...prev, branch];
      persistBranchesForCurrentUser(next);
      return next;
    });
  }, [persistBranchesForCurrentUser]);

  const updateBranchOptimistic = useCallback(
    (id: string, patch: Partial<Pick<Branch, 'name' | 'address' | 'isActive'>>) => {
      setBranches((prev) => {
        const next = prev.map((b) => (b.id === id ? { ...b, ...patch } : b));
        persistBranchesForCurrentUser(next);
        return next;
      });
    },
    [persistBranchesForCurrentUser],
  );

  const removeBranchOptimistic = useCallback((id: string) => {
    setBranches((prev) => {
      const next = prev.filter((b) => b.id !== id);
      persistBranchesForCurrentUser(next);
      // If the user just deleted the currently active branch, safely fall back
      // to the primary branch or 'all' so the UI never hangs on a deleted ID.
      setActiveBranchId((curr) => {
        if (curr !== id) return curr;
        const primary = next.find((b) => b.isPrimary) || next[0];
        const fallback = primary?.id || activeBusinessIdRef.current || 'all';
        if (typeof window !== 'undefined') {
          const targetUserId = lastLoadedUserIdRef.current || getTargetUserId(user?.uid);
          if (targetUserId) {
            safeSetLocalStorage(branchCacheKeys(targetUserId).activeBranch, fallback);
          }
        }
        return fallback;
      });
      return next;
    });
  }, [persistBranchesForCurrentUser, user?.uid]);

  const value: BranchContextType = {
    activeBranchId,
    setActiveBranchId: handleSetActiveBranch,
    branches,
    isLoadingBranches,
    isMultiBranchEnabled: branches.length > 1,
    lockedBranchId,
    canSwitchBranches: !lockedBranchId,
    refreshBranches,
    addBranchOptimistic,
    updateBranchOptimistic,
    removeBranchOptimistic,
  };

  return (
    <BranchContext.Provider value={value}>
      {children}
    </BranchContext.Provider>
  );
}

export function useBranch() {
  const context = useContext(BranchContext);
  if (context === undefined) {
    throw new Error('useBranch must be used within a BranchProvider');
  }
  return context;
}
