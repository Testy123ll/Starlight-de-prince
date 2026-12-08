import { cn } from "@/lib/utils";

export type BadgeTone = "success" | "warning" | "info" | "danger" | "neutral" | "accent";

const TONE_CLASSES: Record<BadgeTone, string> = {
  success: "bg-[#DCFCE7] text-[#166534]",
  warning: "bg-[#FEF3C7] text-[#92400E]",
  info: "bg-[#DBEAFE] text-[#1E40AF]",
  danger: "bg-[#FEE2E2] text-[#991B1B]",
  neutral: "bg-[#F1F5F9] text-[#475569]",
  accent: "bg-[#F7EDE6] text-[#7C3F1D]",
};

export function StatusBadge({
  label,
  tone = "neutral",
  className,
}: {
  label: string;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium leading-none",
        TONE_CLASSES[tone],
        className
      )}
    >
      {label}
    </span>
  );
}
