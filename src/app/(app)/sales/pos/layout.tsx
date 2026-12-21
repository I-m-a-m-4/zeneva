
"use client";

import { usePathname } from "next/navigation";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { usePOS } from "@/context/pos-context";
import { isCoreFeatureBlocked } from "@/lib/plan";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CustomerDisplayPosControl } from "@/components/pos/customer-display-sync";

const steps = [
  { name: "Select Products", path: "/sales/pos/select-products" },
  { name: "Customer", path: "/sales/pos/customer" },
  { name: "Payment", path: "/sales/pos/payment" },
  { name: "Review", path: "/sales/pos/review" },
];

export default function POSLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const currentStepIndex = steps.findIndex((step) => pathname === step.path);
  const { business } = usePOS();
  const isReadOnly = business ? isCoreFeatureBlocked(business) : false;

  return (
    <div className="px-2 py-6 sm:px-6 sm:py-6 mx-auto w-full max-w-[2000px]">
      <nav aria-label="Progress" className="mb-8 no-print flex items-center justify-between gap-4 flex-wrap">
        <ol role="list" className="flex items-center">
          {steps.map((step, stepIdx) => (
            <li
              key={step.name}
              className={cn(
                stepIdx !== steps.length - 1 ? "pr-16 sm:pr-24" : "",
                "relative"
              )}
            >
              {stepIdx < currentStepIndex ? (
                <>
                  <div
                    className="absolute inset-0 flex items-center"
                    aria-hidden="true"
                  >
                    <div className="h-0.5 w-full bg-primary" />
                  </div>
                  <div className="relative flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground">
                    <span className="text-sm">{stepIdx + 1}</span>
                  </div>
                </>
              ) : stepIdx === currentStepIndex ? (
                <>
                  <div
                    className="absolute inset-0 flex items-center"
                    aria-hidden="true"
                  >
                    <div className="h-0.5 w-full bg-border" />
                  </div>
                  <div className="relative flex h-8 w-8 items-center justify-center rounded-full border-2 border-primary bg-background">
                    <span className="text-sm text-primary">{stepIdx + 1}</span>
                  </div>
                  <div className="absolute top-10 text-center text-xs text-primary font-semibold left-1/2 -translate-x-1/2 whitespace-nowrap">{step.name}</div>
                </>
              ) : (
                <>
                  <div
                    className="absolute inset-0 flex items-center"
                    aria-hidden="true"
                  >
                    <div className="h-0.5 w-full bg-border" />
                  </div>
                  <div className="group relative flex h-8 w-8 items-center justify-center rounded-full border-2 border-border bg-background">
                    <span className="text-sm text-muted-foreground">{stepIdx + 1}</span>
                  </div>
                  <div className="absolute top-10 text-center text-xs text-muted-foreground left-1/2 -translate-x-1/2 whitespace-nowrap">{step.name}</div>
                </>
              )}
            </li>
          ))}
        </ol>
        <CustomerDisplayPosControl />
      </nav>
      {children}
    </div>
  );
}
