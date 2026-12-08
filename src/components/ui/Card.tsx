import * as React from "react";
import { cn } from "@/lib/utils";

export function Card({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-xl border border-[#E5DFD7] bg-white p-4 sm:p-5 shadow-[0_2px_8px_rgba(24,21,18,0.05)]",
        className
      )}
      {...props}
    />
  );
}
