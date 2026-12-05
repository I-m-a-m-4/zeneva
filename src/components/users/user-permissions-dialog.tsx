
'use client';

import * as React from 'react';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { useFirestore } from '@/firebase';
import { doc, updateDoc } from 'firebase/firestore';
import { useToast } from '@/hooks/use-toast';
import { UserProfile } from '@/types';
import { Loader2, Shield, Layout, Package, Users, Tag, History, ShoppingBag, Lock, ShoppingCart, Trash2, Download, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import {
    type PermissionId,
    getDefaultPermissionForRole,
    buildDefaultPermissionsForRole,
    isBusinessOwner,
} from '@/lib/permissions';
import { usePOS } from '@/context/pos-context';

interface PermissionItem {
    id: PermissionId;
    label: string;
    description: string;
    icon: React.ReactNode;
}

const PERMISSIONS: PermissionItem[] = [
    {
        id: 'record_sales',
        label: 'Record Sales (POS)',
        description: 'Ability to process transactions and record sales in the Point of Sale.',
        icon: <ShoppingCart className="h-4 w-4" />
    },
    {
        id: 'view_reports',
        label: 'View Reports',
        description: 'Access to business analytics, revenue reports, and sales charts.',
        icon: <Layout className="h-4 w-4" />
    },
    {
        id: 'manage_inventory',
        label: 'Manage Inventory',
        description: 'Add, edit, or delete products and manage stock levels.',
        icon: <Package className="h-4 w-4" />
    },
    {
        id: 'view_customers',
        label: 'Manage Customers',
        description: 'View customer history, loyalty points, and profiles.',
        icon: <Users className="h-4 w-4" />
    },
    {
        id: 'apply_discounts',
        label: 'Apply Discounts',
        description: 'Ability to apply manual discounts to orders in the POS.',
        icon: <Tag className="h-4 w-4" />
    },
    {
        id: 'override_prices',
        label: 'Override Prices',
        description: 'Manually change product prices during a transaction.',
        icon: <Lock className="h-4 w-4" />
    },
    {
        id: 'void_sales',
        label: 'Void Sales',
        description: 'Ability to cancel completed sales, restore inventory, and void receipts.',
        icon: <Trash2 className="h-4 w-4" />
    },
    {
        id: 'view_audit_logs',
        label: 'View Audit Logs',
        description: 'See detailed history of all staff actions and system changes.',
        icon: <History className="h-4 w-4" />
    },
    {
        id: 'manage_online_orders',
        label: 'Manage Online Orders',
        description: 'View and update status of orders from the web storefront.',
        icon: <ShoppingBag className="h-4 w-4" />
    },
    {
        id: 'export_data',
        label: 'Export Business Data',
        description: 'Download customer lists, product catalogs, and accounting spreadsheets.',
        icon: <Download className="h-4 w-4" />
    }
];

interface UserPermissionsDialogProps {
    isOpen: boolean;
    onOpenChange: (open: boolean) => void;
    user: UserProfile | null;
    onSuccess?: () => void;
}

export default function UserPermissionsDialog({ isOpen, onOpenChange, user, onSuccess }: UserPermissionsDialogProps) {
    const firestore = useFirestore();
    const { business } = usePOS();
    const { toast } = useToast();
    const [isSaving, setIsSaving] = React.useState(false);
    const [permissions, setPermissions] = React.useState<Record<string, boolean>>({});
    const isTargetOwner = isBusinessOwner(user, business?.ownerId);

    const getInitialValue = (permissionId: PermissionId, role: string) =>
        getDefaultPermissionForRole(permissionId, role);

    React.useEffect(() => {
        if (user) {
            const current = user.permissions || {};
            const initial: Record<string, boolean> = {};
            
            PERMISSIONS.forEach(p => {
                // Use saved value if it exists, otherwise fall back to role default
                if (current[p.id] !== undefined) {
                    initial[p.id] = current[p.id];
                } else {
                    initial[p.id] = getInitialValue(p.id, user.role);
                }
            });
            
            setPermissions(initial);
        }
    }, [user]);

    const handleToggle = (id: string) => {
        setPermissions(prev => ({
            ...prev,
            [id]: !prev[id]
        }));
    };

    const handleSave = async () => {
        if (!user || !firestore || isTargetOwner) return;

        if (typeof navigator !== 'undefined' && !navigator.onLine) {
            toast({
                title: "Offline",
                description: "Updating user permissions requires an active internet connection.",
                variant: "destructive",
            });
            return;
        }

        // Compute diff before writing so clicking Save with no changes costs 0 Firestore writes.
        const originalPermissions: Record<string, boolean> = {};
        const currentSaved = user.permissions || {};
        PERMISSIONS.forEach(p => {
            if (currentSaved[p.id] !== undefined) {
                originalPermissions[p.id] = currentSaved[p.id];
            } else {
                originalPermissions[p.id] = getInitialValue(p.id, user.role);
            }
        });

        const granted: string[] = [];
        const revoked: string[] = [];

        for (const p of PERMISSIONS) {
            const originalVal = !!originalPermissions[p.id];
            const newVal = !!permissions[p.id];
            if (newVal !== originalVal) {
                if (newVal) granted.push(p.label);
                else revoked.push(p.label);
            }
        }

        // Only store overrides that actually depart from the role's baseline defaults;
        // resetting to role defaults writes `{}` so future role updates stay clean.
        const overridesToStore: Record<string, boolean> = {};
        for (const p of PERMISSIONS) {
            const roleDefault = getInitialValue(p.id, user.role);
            if (!!permissions[p.id] !== roleDefault) {
                overridesToStore[p.id] = !!permissions[p.id];
            }
        }

        const storedChanged = JSON.stringify(currentSaved) !== JSON.stringify(overridesToStore);
        if (granted.length === 0 && revoked.length === 0 && !storedChanged) {
            onOpenChange(false);
            return;
        }

        setIsSaving(true);
        const userRef = doc(firestore, 'users', user.id);

        try {
            await updateDoc(userRef, {
                permissions: overridesToStore
            });

            if (granted.length > 0 || revoked.length > 0) {
                const boldList = (items: string[]) => items.map(item => `**${item}**`).join(', ');
                let notifBody = "Your permissions have been updated.";
                if (granted.length > 0 && revoked.length > 0) {
                    notifBody = `Your permissions have been updated. Granted: ${boldList(granted)}. Revoked: ${boldList(revoked)}.`;
                } else if (granted.length > 0) {
                    notifBody = `Your permissions have been updated. You now have access to: ${boldList(granted)}.`;
                } else if (revoked.length > 0) {
                    notifBody = `Your permissions have been updated. Your access has been restricted for: ${boldList(revoked)}.`;
                }

                const { collection, addDoc, serverTimestamp } = await import('firebase/firestore');
                const notifRef = collection(firestore, `users/${user.id}/notifications`);
                await addDoc(notifRef, {
                    title: "Access Permissions Updated",
                    body: notifBody,
                    createdAt: serverTimestamp(),
                    read: false,
                    type: 'permission_update'
                });
            }

            toast({
                title: "Permissions Updated",
                description: `${user.name}'s access settings have been saved.`,
                variant: "success"
            });
            
            onSuccess?.();
            onOpenChange(false);
        } catch (error: any) {
            toast({
                title: "Error",
                description: error.message || "Could not save permissions.",
                variant: "destructive"
            });
        } finally {
            setIsSaving(false);
        }
    };

    if (!user) return null;

    return (
        <Dialog open={isOpen} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-md">
                <DialogHeader>
                    <div className="flex items-center gap-2 mb-2">
                        <div className="p-2 bg-primary/10 rounded-lg">
                            <Shield className="h-5 w-5 text-primary" />
                        </div>
                        <DialogTitle>Access Control</DialogTitle>
                    </div>
                    <DialogDescription asChild>
                        <div className="text-sm text-muted-foreground">
                            Grant or restrict specific functions for <strong>{user.name}</strong>.
                            <Badge variant="outline" className="ml-2 capitalize text-[10px] py-0 h-4">
                                Role: {user.role.replace('_', ' ')}
                            </Badge>
                        </div>
                    </DialogDescription>
                </DialogHeader>

                <div className="py-4 space-y-5 max-h-[60vh] overflow-y-auto pr-2">
                    {isTargetOwner && (
                        <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                            The business owner always retains full access and cannot be restricted.
                        </div>
                    )}
                    {PERMISSIONS.map((item) => {
                        const roleDefault = getDefaultPermissionForRole(item.id, user.role);
                        const isCustomized = !!permissions[item.id] !== roleDefault;
                        return (
                            <div key={item.id} className="flex items-start justify-between gap-4">
                                <div className="flex gap-3">
                                    <div className="mt-1 p-1.5 bg-muted rounded-md text-muted-foreground">
                                        {item.icon}
                                    </div>
                                    <div className="space-y-0.5">
                                        <div className="flex items-center gap-1.5">
                                            <Label htmlFor={item.id} className="text-sm font-semibold cursor-pointer">
                                                {item.label}
                                            </Label>
                                            {isCustomized && (
                                                <Badge variant="secondary" className="text-[10px] py-0 h-4 px-1.5">
                                                    Custom
                                                </Badge>
                                            )}
                                        </div>
                                        <p className="text-xs text-muted-foreground leading-normal max-w-[240px]">
                                            {item.description}
                                        </p>
                                    </div>
                                </div>
                                <Switch 
                                    id={item.id} 
                                    disabled={isTargetOwner}
                                    checked={isTargetOwner ? true : !!permissions[item.id]} 
                                    onCheckedChange={() => handleToggle(item.id)}
                                />
                            </div>
                        );
                    })}
                </div>

                <DialogFooter className="pt-4 border-t flex flex-col-reverse sm:flex-row sm:justify-between gap-2">
                    {!isTargetOwner ? (
                        <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setPermissions(buildDefaultPermissionsForRole(user.role))}
                            disabled={isSaving}
                            className="text-xs text-muted-foreground"
                        >
                            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                            Reset to Role Defaults
                        </Button>
                    ) : <div />}
                    <div className="flex items-center justify-end gap-2">
                        <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={isSaving}>
                            Cancel
                        </Button>
                        {!isTargetOwner && (
                            <Button onClick={handleSave} disabled={isSaving}>
                                {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                                Save Permissions
                            </Button>
                        )}
                    </div>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
