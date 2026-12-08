import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[10px] text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#7C3F1D] focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 min-h-12 px-5 py-3 cursor-pointer",
  {
    variants: {
      variant: {
        primary: "bg-[#7C3F1D] text-white hover:bg-[#633115]",
        secondary: "bg-[#F7EDE6] text-[#7C3F1D] hover:bg-[#EFE0D5]",
        outline:
          "border border-[#CFC6BA] bg-white text-[#181512] hover:bg-[#F3EFEA]",
        destructive: "bg-[#991B1B] text-white hover:bg-[#7F1D1D]",
        ghost: "text-[#575049] hover:bg-[#F3EFEA] hover:text-[#181512]",
      },
      size: {
        default: "min-h-12 px-5 py-3",
        sm: "min-h-10 px-3.5 py-2 text-xs",
        lg: "min-h-14 px-6 py-3.5 text-base",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
);
Button.displayName = "Button";
