import * as React from "react";
import { cn } from "@/lib/utils";

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  helperText?: string;
  errorText?: string;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, helperText, errorText, id, ...props }, ref) => {
    const generatedId = React.useId();
    const inputId = id ?? generatedId;

    return (
      <div className="flex flex-col gap-1.5">
        {label ? (
          <label htmlFor={inputId} className="text-xs font-medium text-[#181512]">
            {label}
          </label>
        ) : null}
        <input
          id={inputId}
          ref={ref}
          className={cn(
            "min-h-12 w-full rounded-[10px] border bg-white px-3.5 text-[15px] text-[#181512] placeholder:text-[#857D74] transition-colors focus:outline-none focus:ring-2 focus:ring-[#7C3F1D] disabled:cursor-not-allowed disabled:bg-[#F3EFEA] disabled:text-[#857D74]",
            errorText ? "border-[#991B1B]" : "border-[#E5DFD7]",
            className
          )}
          {...props}
        />
        {errorText ? (
          <p className="text-xs font-medium text-[#991B1B]">{errorText}</p>
        ) : helperText ? (
          <p className="text-xs text-[#575049]">{helperText}</p>
        ) : null}
      </div>
    );
  }
);
Input.displayName = "Input";
