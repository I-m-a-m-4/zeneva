'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { v4 as uuidv4 } from 'uuid';
import { useBranch } from '@/context/branch-context';
import { usePOS } from '@/context/pos-context';
import { featurePlan, hasBusinessFeatures } from '@/lib/plan';
import {
  branchLimit,
  buildClonedBranchProductPayloads,
  canCreateAdditionalBranch,
  canManageBranches,
  chunkBranchClonePayloads,
  computeBranchStats,
  hasMultiBranchAccess,
  recordBelongsToBranch,
} from '@/lib/branches';
import { Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Checkbox } from '@/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { collection, addDoc, serverTimestamp, updateDoc, doc, deleteDoc, query, where, getDocs } from 'firebase/firestore';
import { useFirestore } from '@/firebase';
import { Store, MapPin, Plus, Trash2, Pencil, Loader2, AlertTriangle, Users, Package, TrendingUp, CheckCircle2, X, Sparkles, Check, Copy } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import type { Branch } from '@/types';
import { cn } from '@/lib/utils';

export default function BranchesSettingsPage() {
  const router = useRouter();
  const {
    branches,
    isLoadingBranches,
    activeBranchId,
    setActiveBranchId,
    addBranchOptimistic,
    updateBranchOptimistic,
    removeBranchOptimistic,
  } = useBranch();
  const {
    business,
    products,
    receipts,
    allProductsUnfiltered,
    allReceiptsUnfiltered,
    currencySymbol,
    currentUserProfile,
    addToQueue,
    isReadOnly,
  } = usePOS();
  const firestore = useFirestore();
  const { toast } = useToast();

  // All hooks MUST run unconditionally before any early return (Rules of Hooks).
  const [mounted, setMounted] = useState(false);
  const [usersList, setUsersList] = useState<any[]>([]);
  const [isAdding, setIsAdding] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [isUpgradeOpen, setIsUpgradeOpen] = useState(false);
  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchAddress, setNewBranchAddress] = useState('');
  const [copyCatalogFromPrimary, setCopyCatalogFromPrimary] = useState(false);

  const [editingBranch, setEditingBranch] = useState<Branch | null>(null);
  const [editBranchName, setEditBranchName] = useState('');
  const [editBranchAddress, setEditBranchAddress] = useState('');
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  const [isDeleting, setIsDeleting] = useState<string | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [branchToDelete, setBranchToDelete] = useState<{
    id: string;
    name: string;
    productsCount: number;
    usersCount: number;
  } | null>(null);
  const [confirmBranchName, setConfirmBranchName] = useState('');

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!business?.id || !firestore) return;
    let cancelled = false;
    const fetchUsers = async () => {
      try {
        const q = query(collection(firestore, 'users'), where('businessId', '==', business.id));
        const snap = await getDocs(q);
        if (!cancelled) {
          setUsersList(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        }
      } catch (err) {
        console.error('Error fetching users for branch stats:', err);
      }
    };
    fetchUsers();
    return () => {
      cancelled = true;
    };
  }, [business?.id, firestore]);

  // Always compute per-branch stats against UNFILTERED tenant collections so
  // switching `activeBranchId` never zeroes out sibling branch cards.
  const unfilteredProducts = allProductsUnfiltered ?? products ?? [];
  const unfilteredReceipts = allReceiptsUnfiltered ?? receipts ?? [];

  const primaryBranch = useMemo(
    () => branches.find((b) => b.isPrimary) || branches.find((b) => b.id === business?.id) || null,
    [branches, business?.id],
  );

  const primaryCatalogProducts = useMemo(() => {
    if (!business?.id) return [];
    const primaryId = primaryBranch?.id || business.id;
    return unfilteredProducts.filter((p) => recordBelongsToBranch(p.branchId, primaryId, true));
  }, [unfilteredProducts, primaryBranch?.id, business?.id]);

  const isOwnerOrAdmin = canManageBranches(currentUserProfile, business);
  const plan = featurePlan(business);
  const isBusinessPlan = hasBusinessFeatures(business);
  const hasBranchAccess = hasMultiBranchAccess(business);
  const maxBranches = branchLimit(business);
  const canAddMoreBranches = canCreateAdditionalBranch(business, branches.length);

  if (!mounted) return null;

  if (currentUserProfile && !isOwnerOrAdmin) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[65vh] p-6 text-center space-y-4">
        <div className="p-4 rounded-full bg-destructive/10 text-destructive shadow-sm">
          <AlertTriangle className="h-8 w-8" />
        </div>
        <h2 className="text-xl font-extrabold tracking-tight">Access Restricted</h2>
        <p className="text-sm text-muted-foreground max-w-md leading-relaxed">
          Multi-branch management and location settings are strictly restricted to the business owner and administrators.
        </p>
      </div>
    );
  }

  const formatSales = (amount: number) => {
    const sym = currencySymbol || '₦';
    if (amount >= 1_000_000) return `${sym}${(amount / 1_000_000).toFixed(1)}M`;
    if (amount >= 1_000) return `${sym}${(amount / 1_000).toFixed(1)}K`;
    return `${sym}${amount.toLocaleString()}`;
  };

  const handleAddNewBranchClick = () => {
    if (isReadOnly) {
      toast({
        title: 'Plan Expired (Read-Only Mode)',
        description: 'Renew or upgrade your subscription to add new branches.',
        variant: 'destructive',
      });
      return;
    }
    if (canAddMoreBranches) {
      setCopyCatalogFromPrimary(false);
      setIsDialogOpen(true);
    } else {
      setIsUpgradeOpen(true);
    }
  };

  const handleSelectBranch = (branchId: string) => {
    setActiveBranchId(branchId);
    toast({
      title: 'Branch Switched',
      description: 'You are now operating under the selected branch.',
    });
  };

  const handleCreateBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    const isValidBusinessId = Boolean(
      business?.id &&
      business.id !== 'undefined' &&
      business.id !== 'null' &&
      business.id !== 'none' &&
      business.id.trim() !== '',
    );
    const trimmedName = newBranchName.trim();
    const trimmedAddress = newBranchAddress.trim();
    if (!isValidBusinessId || !business?.id || !firestore || !trimmedName) return;

    if (isReadOnly || !canCreateAdditionalBranch(business, branches.length)) {
      setIsDialogOpen(false);
      setIsUpgradeOpen(true);
      return;
    }

    const duplicate = branches.some(
      (b) => b.name.trim().toLowerCase() === trimmedName.toLowerCase(),
    );
    if (duplicate) {
      toast({
        title: 'Branch name already exists',
        description: `You already have a branch named "${trimmedName}". Please choose a distinct name.`,
        variant: 'destructive',
      });
      return;
    }

    try {
      setIsAdding(true);

      const newBranchPayload = {
        businessId: business.id,
        name: trimmedName,
        address: trimmedAddress,
        isPrimary: branches.length === 0,
        isActive: true,
        createdAt: serverTimestamp(),
      };

      const docRef = await addDoc(collection(firestore, 'branches'), newBranchPayload);

      if (!business.settings?.multiBranchEnabled) {
        await updateDoc(doc(firestore, 'businessInstances', business.id), {
          'settings.multiBranchEnabled': true,
        });
      }

      // Immediately hydrate the new branch into BranchProvider BEFORE switching
      // activeBranchId so `pos-context`'s `branchScopesBusiness` recognises it
      // synchronously with zero page reload.
      const createdBranch: Branch = {
        id: docRef.id,
        businessId: business.id,
        name: trimmedName,
        address: trimmedAddress,
        isPrimary: newBranchPayload.isPrimary,
        isActive: true,
        createdAt: new Date(),
      };
      addBranchOptimistic(createdBranch);
      setActiveBranchId(docRef.id);

      let clonedCount = 0;
      if (copyCatalogFromPrimary && primaryCatalogProducts.length > 0) {
        const clonedPayloads = buildClonedBranchProductPayloads(
          primaryCatalogProducts,
          docRef.id,
          business.id,
          () => uuidv4(),
        );
        const chunks = chunkBranchClonePayloads(clonedPayloads, 400);
        chunks.forEach((productsChunk, idx) => {
          addToQueue(
            {
              type: 'bulk-add-products',
              payload: {
                businessId: business.id,
                branchId: docRef.id,
                products: productsChunk,
              },
            },
            `Cloning ${productsChunk.length} products to ${trimmedName} (${idx + 1}/${chunks.length})`,
          );
        });
        clonedCount = clonedPayloads.length;
      }

      toast({
        title: 'Branch created',
        description:
          clonedCount > 0
            ? `${trimmedName} is ready — ${clonedCount} catalog items queued at 0 stock.`
            : `${trimmedName} has been added to your business.`,
      });

      setNewBranchName('');
      setNewBranchAddress('');
      setIsDialogOpen(false);

      // Navigate to the authenticated dashboard (never public landing '/')
      router.push('/dashboard');
    } catch (err: any) {
      console.error(err);
      toast({
        title: 'Error creating branch',
        description: err.message || 'Please check your permissions.',
        variant: 'destructive',
      });
    } finally {
      setIsAdding(false);
    }
  };

  const handleOpenEdit = (branch: Branch) => {
    if (isReadOnly) {
      toast({
        title: 'Plan Expired (Read-Only Mode)',
        description: 'Renew your plan to edit branch details.',
        variant: 'destructive',
      });
      return;
    }
    setEditingBranch(branch);
    setEditBranchName(branch.name || '');
    setEditBranchAddress(branch.address || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBranch || !firestore || !business?.id) return;
    const trimmedName = editBranchName.trim();
    const trimmedAddress = editBranchAddress.trim();
    if (!trimmedName) return;

    const duplicate = branches.some(
      (b) => b.id !== editingBranch.id && b.name.trim().toLowerCase() === trimmedName.toLowerCase(),
    );
    if (duplicate) {
      toast({
        title: 'Branch name already exists',
        description: `Another branch is already named "${trimmedName}".`,
        variant: 'destructive',
      });
      return;
    }

    try {
      setIsSavingEdit(true);
      await updateDoc(doc(firestore, 'branches', editingBranch.id), {
        name: trimmedName,
        address: trimmedAddress,
      });
      // Keep primary branch name/address synced with businessInstances so
      // BranchProvider's primary-sync never reverts the edit on next load.
      if (editingBranch.isPrimary || editingBranch.id === business.id) {
        await updateDoc(doc(firestore, 'businessInstances', business.id), {
          name: trimmedName,
          address: trimmedAddress,
        });
      }
      updateBranchOptimistic(editingBranch.id, {
        name: trimmedName,
        address: trimmedAddress,
      });
      toast({
        title: 'Branch updated',
        description: `${trimmedName} details have been saved.`,
      });
      setEditingBranch(null);
    } catch (err: any) {
      console.error(err);
      toast({
        title: 'Error updating branch',
        description: err.message || 'Could not update branch details.',
        variant: 'destructive',
      });
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleDeleteTrigger = (
    branchId: string,
    branchName: string,
    isPrimary: boolean,
    productsCount: number,
    usersCount: number,
  ) => {
    if (isPrimary) {
      toast({ title: 'Cannot delete primary branch', variant: 'destructive' });
      return;
    }
    if (isReadOnly) {
      toast({ title: 'Plan Expired (Read-Only Mode)', variant: 'destructive' });
      return;
    }
    setBranchToDelete({ id: branchId, name: branchName, productsCount, usersCount });
    setConfirmBranchName('');
    setDeleteConfirmOpen(true);
  };

  const handleConfirmDelete = async () => {
    if (!branchToDelete || !firestore) return;
    if (confirmBranchName.trim() !== branchToDelete.name.trim()) {
      toast({
        title: 'Branch name mismatch',
        description: 'Please type the exact name of the branch to confirm deletion.',
        variant: 'destructive',
      });
      return;
    }

    try {
      setIsDeleting(branchToDelete.id);
      setDeleteConfirmOpen(false);
      await deleteDoc(doc(firestore, 'branches', branchToDelete.id));
      removeBranchOptimistic(branchToDelete.id);
      toast({ title: 'Branch deleted successfully' });
    } catch (err: any) {
      toast({ title: 'Error deleting branch', description: err.message, variant: 'destructive' });
    } finally {
      setIsDeleting(null);
      setBranchToDelete(null);
    }
  };

  const showUpgradeOverlay = !hasBranchAccess || isUpgradeOpen;
  const upgradeTargetPlan = plan === 'growth' ? 'Business Plan' : 'Growth or Business Plan';

  return (
    <>
      <div className={cn('space-y-6 w-full max-w-full transition-all duration-500', showUpgradeOverlay && 'blur-[3px] pointer-events-none select-none opacity-40')}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Branch Management</h1>
            <p className="text-muted-foreground mt-1">
              Create and manage multiple store locations for your business.
              {Number.isFinite(maxBranches) && hasBranchAccess && (
                <span className="ml-2 text-xs font-semibold text-primary">
                  ({branches.length} / {maxBranches} locations used)
                </span>
              )}
            </p>
          </div>

          <Button size="lg" className="shrink-0 gap-2" onClick={handleAddNewBranchClick} disabled={isReadOnly}>
            <Plus className="h-4 w-4" />
            Add New Branch
          </Button>
        </div>

        <div className="flex flex-col gap-4 w-full">
          {isLoadingBranches && hasBranchAccess ? (
            <div className="flex flex-col items-center justify-center h-64 text-center">
              <Loader2 className="h-10 w-10 animate-spin text-primary mb-4" />
              <p className="text-sm text-muted-foreground">Loading branches...</p>
            </div>
          ) : branches.length === 0 ? (
            <Card className="border-dashed w-full">
              <CardContent className="flex flex-col items-center justify-center h-64 text-center">
                <Store className="h-12 w-12 text-muted-foreground/30 mb-4" />
                <h3 className="text-xl font-bold mb-2">No branches yet</h3>
                <p className="text-muted-foreground max-w-sm mb-6">
                  You are currently operating as a single-location business. Add a branch to enable multi-location features.
                </p>
                <Button onClick={handleAddNewBranchClick} variant="outline">
                  Get Started
                </Button>
              </CardContent>
            </Card>
          ) : (
            branches.map((branch) => {
              const stats = computeBranchStats(branch.id, Boolean(branch.isPrimary), {
                users: usersList,
                products: unfilteredProducts,
                receipts: unfilteredReceipts,
              });
              const isCurrentlySelected = activeBranchId === branch.id;
              return (
                <Card
                  key={branch.id}
                  onClick={() => { if (hasBranchAccess) handleSelectBranch(branch.id); }}
                  className={`relative overflow-hidden group border-2 border-dashed shadow-sm cursor-pointer transition-all duration-300 w-full ${
                    isCurrentlySelected
                      ? 'border-orange-500/40 bg-gradient-to-b from-orange-500/10 via-background to-background shadow-md border-2'
                      : 'border-border hover:border-orange-500/30 bg-gradient-to-b from-card to-card/95 hover:from-orange-500/5 hover:to-background'
                  }`}
                >
                  {branch.isPrimary && (
                    <div className="absolute top-0 right-0 bg-orange-500 text-white text-[9px] font-extrabold px-3 py-1 rounded-bl-lg uppercase tracking-widest shadow-sm z-10">
                      Primary
                    </div>
                  )}
                  <CardHeader className="pb-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <CardTitle className="flex items-center gap-2 text-lg font-bold">
                          <div className={`p-1.5 rounded-lg ${isCurrentlySelected ? 'bg-orange-500 text-white shadow-sm' : 'bg-orange-500/10 text-orange-500'}`}>
                            <Store className="h-4.5 w-4.5" />
                          </div>
                          <span className="truncate max-w-[200px] xs:max-w-[280px] sm:max-w-[400px]" title={branch.name}>{branch.name}</span>
                        </CardTitle>
                        {isCurrentlySelected && (
                          <span className="flex items-center gap-1 text-[10px] text-orange-600 dark:text-orange-400 font-bold bg-orange-500/15 border border-orange-500/30 px-2.5 py-0.5 rounded-full select-none whitespace-nowrap shadow-2xs">
                            <CheckCircle2 className="h-3 w-3" /> Active Branch
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {stats.activeUsersCount > 0 ? (
                          <span className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-500 font-bold bg-emerald-500/10 px-2.5 py-0.5 rounded-full select-none animate-pulse">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            {stats.activeUsersCount} Active Now
                          </span>
                        ) : (
                          <span className="flex items-center gap-1.5 text-xs text-muted-foreground font-semibold bg-muted/60 px-2.5 py-0.5 rounded-full select-none">
                            <span className="h-1.5 w-1.5 rounded-full bg-muted-foreground/30" />
                            Idle
                          </span>
                        )}
                      </div>
                    </div>
                    <CardDescription className="flex items-start gap-2 pt-1.5 text-xs leading-relaxed">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60 mt-0.5" />
                      <span>{branch.address || 'No address registered'}</span>
                    </CardDescription>
                  </CardHeader>

                  <CardContent className="pb-4">
                    <div className="grid grid-cols-2 md:grid-cols-5 gap-2.5 w-full" onClick={(e) => e.stopPropagation()}>
                      <div className="flex flex-col items-center justify-center p-3 bg-muted/40 rounded-xl border border-muted/50 text-center">
                        <p className="text-[9px] uppercase font-bold text-muted-foreground tracking-wider flex items-center gap-1 select-none">
                          <Users className="h-3.5 w-3.5 text-orange-500" /> Staff
                        </p>
                        <p className="text-sm font-extrabold text-black dark:text-white mt-1">
                          {stats.activeUsersCount} <span className="text-xs font-normal text-black/60 dark:text-white/60">/ {stats.usersCount} online</span>
                        </p>
                      </div>
                      <div className="flex flex-col items-center justify-center p-3 bg-muted/40 rounded-xl border border-muted/50 text-center">
                        <p className="text-[9px] uppercase font-bold text-muted-foreground tracking-wider flex items-center gap-1 select-none">
                          <Package className="h-3.5 w-3.5 text-orange-500" /> Catalog
                        </p>
                        <p className="text-sm font-extrabold text-black dark:text-white mt-1">
                          {stats.productsCount} <span className="text-xs font-normal text-black/60 dark:text-white/60">items</span>
                        </p>
                      </div>
                      <div className="flex flex-col items-center justify-center p-3 bg-muted/40 rounded-xl border border-muted/50 text-center">
                        <p className="text-[9px] uppercase font-bold text-muted-foreground tracking-wider flex items-center gap-1 select-none">
                          <AlertTriangle className="h-3.5 w-3.5 text-amber-500" /> Low Stock
                        </p>
                        <p className={`text-sm font-extrabold mt-1 ${stats.lowStockCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-black dark:text-white'}`}>
                          {stats.lowStockCount} <span className="text-xs font-normal text-black/60 dark:text-white/60">alerts</span>
                        </p>
                      </div>
                      <div className="flex flex-col items-center justify-center p-3 bg-muted/40 rounded-xl border border-muted/50 text-center">
                        <p className="text-[9px] uppercase font-bold text-muted-foreground tracking-wider flex items-center gap-1 select-none">
                          <Store className="h-3.5 w-3.5 text-orange-500" /> Txns
                        </p>
                        <p className="text-sm font-extrabold text-black dark:text-white mt-1">
                          {stats.salesCount} <span className="text-xs font-normal text-black/60 dark:text-white/60">sales</span>
                        </p>
                      </div>
                      <div className="flex flex-col items-center justify-center p-3 bg-muted/40 rounded-xl border border-muted/50 text-center col-span-2 md:col-span-1">
                        <p className="text-[9px] uppercase font-bold text-muted-foreground tracking-wider flex items-center gap-1 select-none">
                          <TrendingUp className="h-3.5 w-3.5 text-emerald-500" /> Revenue
                        </p>
                        <p className="text-sm font-extrabold text-black dark:text-white mt-1">
                          {formatSales(stats.salesVolume)}
                        </p>
                      </div>
                    </div>
                  </CardContent>

                  <CardFooter className="bg-muted/30 py-3 px-4 sm:px-6 flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 border-t border-muted/20" onClick={(e) => e.stopPropagation()}>
                    <div className="flex flex-wrap items-center justify-between sm:justify-start gap-3 w-full sm:w-auto">
                      <p className="text-[10px] text-black/70 dark:text-white/70 font-semibold">ID: {branch.id.slice(0, 8)}</p>
                      {isCurrentlySelected ? (
                        <span className="flex items-center justify-center gap-1.5 text-xs font-bold text-orange-600 dark:text-orange-400 bg-orange-500/10 px-3 py-1.5 rounded-lg border border-orange-500/20 w-full sm:w-auto">
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> Currently Operating Branch
                        </span>
                      ) : (
                        <Button size="sm" variant="outline" className="text-xs font-bold border-orange-500/40 text-orange-500 hover:bg-orange-500 hover:text-white h-8 w-full sm:w-auto" onClick={() => handleSelectBranch(branch.id)}>
                          Switch to this Branch
                        </Button>
                      )}
                    </div>
                    <div className="flex items-center gap-1 self-end sm:self-auto shrink-0">
                      {hasBranchAccess && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-muted-foreground hover:bg-muted hover:text-foreground h-8 w-8 rounded-full"
                          disabled={isReadOnly}
                          onClick={(e) => { e.stopPropagation(); handleOpenEdit(branch); }}
                          title="Edit branch details"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      {!branch.isPrimary && hasBranchAccess && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="text-destructive/80 hover:bg-destructive/10 hover:text-destructive h-8 w-8 rounded-full"
                          disabled={isDeleting === branch.id || isReadOnly}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteTrigger(branch.id, branch.name, Boolean(branch.isPrimary), stats.productsCount, stats.usersCount);
                          }}
                          title="Delete branch"
                        >
                          {isDeleting === branch.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                        </Button>
                      )}
                    </div>
                  </CardFooter>
                </Card>
              );
            })
          )}
        </div>
      </div>

      {showUpgradeOverlay && (
        <div className="absolute inset-0 z-30 flex items-center justify-center p-4 bg-background/5 backdrop-blur-[2px] pointer-events-auto">
          <Card className="w-full max-w-lg border border-dashed border-orange-500/40 shadow-md bg-gradient-to-b from-orange-500/10 via-background to-background backdrop-blur-md overflow-hidden relative">
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-4 top-4 rounded-full h-8 w-8 text-muted-foreground hover:text-foreground hover:bg-muted/50 z-20"
              onClick={() => {
                if (!hasBranchAccess) {
                  router.push('/settings');
                } else {
                  setIsUpgradeOpen(false);
                }
              }}
            >
              <X className="h-4 w-4" />
            </Button>

            <CardHeader className="text-center pt-10 pb-4">
              <div className="mx-auto mb-6 relative w-24 h-24 flex items-center justify-center">
                <div className="absolute inset-0 bg-amber-500/10 blur-xl rounded-full scale-150 animate-pulse" />
                <Sparkles className="absolute -top-1 -right-1 h-5 w-5 text-amber-500 animate-bounce" />
                <Sparkles className="absolute -bottom-2 -left-2 h-4 w-4 text-amber-400 opacity-75" />
                <div className="absolute top-8 -left-4 h-2.5 w-2.5 rounded-full bg-amber-300 animate-ping" />
                <div className="absolute bottom-8 -right-4 h-2 w-2 rounded-full bg-amber-400" />
                <div className="relative z-10 w-20 h-20 rounded-2xl bg-gradient-to-br from-amber-400 via-orange-500 to-pink-600 p-[3px] shadow-lg">
                  <div className="w-full h-full bg-background rounded-[13px] flex items-center justify-center">
                    <Store className="h-9 w-9 text-orange-500" />
                  </div>
                </div>
              </div>

              <CardTitle className="text-2xl sm:text-3xl font-black tracking-tight text-foreground px-4">
                {plan === 'growth' ? 'Branch Limit Reached (3/3)' : 'Multi-Branch Management'}
              </CardTitle>
              <CardDescription className="text-sm sm:text-base mt-2 px-6">
                {plan === 'growth'
                  ? 'Your Growth plan includes up to 3 store locations. Upgrade to Business for unlimited branches.'
                  : 'Scale your business across multiple locations. Growth supports up to 3 branches; Business unlocks unlimited locations.'}
              </CardDescription>
            </CardHeader>
            <CardContent className="px-6 sm:px-8 pb-8 space-y-6">
              <div className="space-y-3.5">
                <div className="flex items-start gap-3">
                  <Check className="h-5 w-5 text-amber-500 mt-0.5 shrink-0" />
                  <p className="text-sm text-muted-foreground text-left">
                    <strong className="text-foreground font-semibold">{isBusinessPlan || plan === 'growth' ? 'Unlimited Branches' : 'Up to 3 Branches (Growth) or Unlimited (Business)'}</strong>: Add retail outlets or warehouses as you grow.
                  </p>
                </div>
                <div className="flex items-start gap-3">
                  <Check className="h-5 w-5 text-amber-500 mt-0.5 shrink-0" />
                  <p className="text-sm text-muted-foreground text-left">
                    <strong className="text-foreground font-semibold">Per-Branch Inventory</strong>: Manage separate stock levels for each location with 1-click catalog copy.
                  </p>
                </div>
                <div className="flex items-start gap-3">
                  <Check className="h-5 w-5 text-amber-500 mt-0.5 shrink-0" />
                  <p className="text-sm text-muted-foreground text-left">
                    <strong className="text-foreground font-semibold">Locked Staff Assignment</strong>: Cashiers assigned to a branch stay scoped to that location.
                  </p>
                </div>
                <div className="flex items-start gap-3">
                  <Check className="h-5 w-5 text-amber-500 mt-0.5 shrink-0" />
                  <p className="text-sm text-muted-foreground text-left">
                    <strong className="text-foreground font-semibold">Consolidated Reports</strong>: Switch between a single store or All Branches in one click.
                  </p>
                </div>
              </div>

              <div className="pt-2">
                <Button asChild className="w-full h-12 bg-orange-400 hover:bg-orange-500 text-white hover:text-white font-extrabold rounded-full shadow-md hover:scale-[1.01] active:scale-95 transition-all duration-300">
                  <a href="/billing">
                    Upgrade to {upgradeTargetPlan}
                  </a>
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* Create Branch Modal */}
      {isDialogOpen && (
        <div
          className="fixed inset-0 bg-black/60 z-40 pointer-events-auto animate-in fade-in duration-200"
          onClick={() => setIsDialogOpen(false)}
        />
      )}
      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen} modal={false}>
        <DialogContent className="sm:max-w-md z-50">
          <DialogHeader>
            <DialogTitle>Create a New Branch</DialogTitle>
            <DialogDescription>
              Add a new physical location or warehouse to your business.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreateBranch} className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="branchName">Branch Name *</Label>
              <Input
                id="branchName"
                placeholder="e.g. Downtown Store"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="branchAddress">Address (Optional)</Label>
              <Input
                id="branchAddress"
                placeholder="e.g. 123 Main St, Lagos"
                value={newBranchAddress}
                onChange={(e) => setNewBranchAddress(e.target.value)}
              />
            </div>
            {primaryCatalogProducts.length > 0 && (
              <div className="flex items-start space-x-3 rounded-lg border border-dashed border-orange-500/30 bg-orange-500/5 p-3">
                <Checkbox
                  id="copyCatalogFromPrimary"
                  checked={copyCatalogFromPrimary}
                  onCheckedChange={(checked) => setCopyCatalogFromPrimary(checked === true)}
                  className="mt-0.5"
                />
                <div className="space-y-1 leading-none">
                  <Label htmlFor="copyCatalogFromPrimary" className="text-sm font-semibold flex items-center gap-1.5 cursor-pointer">
                    <Copy className="h-3.5 w-3.5 text-orange-500" />
                    Copy {primaryCatalogProducts.length} catalog items at 0 stock
                  </Label>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    Brings over your product names, SKUs, retail/wholesale prices &amp; pack units from {primaryBranch?.name || 'Primary'} with quantity set to 0 so you only enter physical stock counts.
                  </p>
                </div>
              </div>
            )}
            <DialogFooter className="pt-4">
              <Button variant="outline" type="button" onClick={() => setIsDialogOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={isAdding || !newBranchName.trim()}>
                {isAdding && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create Branch
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit Branch Modal */}
      {editingBranch && (
        <div
          className="fixed inset-0 bg-black/60 z-40 pointer-events-auto animate-in fade-in duration-200"
          onClick={() => setEditingBranch(null)}
        />
      )}
      <Dialog open={!!editingBranch} onOpenChange={(open) => { if (!open) setEditingBranch(null); }} modal={false}>
        <DialogContent className="sm:max-w-md z-50">
          <DialogHeader>
            <DialogTitle>Edit Branch Details</DialogTitle>
            <DialogDescription>
              Update the display name or physical address for this location.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveEdit} className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="editBranchName">Branch Name *</Label>
              <Input
                id="editBranchName"
                value={editBranchName}
                onChange={(e) => setEditBranchName(e.target.value)}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="editBranchAddress">Address (Optional)</Label>
              <Input
                id="editBranchAddress"
                placeholder="e.g. 123 Main St, Lagos"
                value={editBranchAddress}
                onChange={(e) => setEditBranchAddress(e.target.value)}
              />
            </div>
            <DialogFooter className="pt-4">
              <Button variant="outline" type="button" onClick={() => setEditingBranch(null)}>Cancel</Button>
              <Button type="submit" disabled={isSavingEdit || !editBranchName.trim()}>
                {isSavingEdit && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Save Changes
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Branch Modal */}
      {deleteConfirmOpen && (
        <div
          className="fixed inset-0 bg-black/60 z-40 pointer-events-auto animate-in fade-in duration-200"
          onClick={() => setDeleteConfirmOpen(false)}
        />
      )}
      <Dialog open={deleteConfirmOpen} onOpenChange={setDeleteConfirmOpen} modal={false}>
        <DialogContent className="max-w-md border-2 border-destructive/20 bg-background shadow-2xl z-50">
          <DialogHeader>
            <DialogTitle className="text-destructive flex items-center gap-2 font-bold text-xl">
              <AlertTriangle className="h-5 w-5" />
              Delete Branch
            </DialogTitle>
            <DialogDescription className="text-sm pt-2 text-muted-foreground">
              This action is permanent and cannot be undone. It will permanently delete <strong className="text-foreground">{branchToDelete?.name}</strong>
              {branchToDelete && (branchToDelete.productsCount > 0 || branchToDelete.usersCount > 0) ? (
                <span>
                  {' '}(currently holding <strong className="text-destructive">{branchToDelete.productsCount} product(s)</strong> and <strong className="text-destructive">{branchToDelete.usersCount} staff member(s)</strong>, which will remain visible only under All Branches until reassigned).
                </span>
              ) : (
                '.'
              )}
              <br /><br />
              To confirm, type the exact name of the branch: <strong className="text-foreground font-mono">{branchToDelete?.name}</strong>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <Label htmlFor="confirmBranch" className="text-xs font-bold text-muted-foreground uppercase tracking-wider">Branch Name</Label>
              <Input
                id="confirmBranch"
                placeholder={`Type "${branchToDelete?.name}" here`}
                value={confirmBranchName}
                onChange={(e) => setConfirmBranchName(e.target.value)}
                className="border-destructive/35 focus-visible:ring-destructive"
              />
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setDeleteConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleConfirmDelete}
              disabled={confirmBranchName.trim() !== branchToDelete?.name?.trim() || isDeleting !== null}
            >
              {isDeleting === branchToDelete?.id ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Trash2 className="mr-2 h-4 w-4" />}
              Delete Branch
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
