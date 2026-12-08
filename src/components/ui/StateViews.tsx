import { AlertCircle, Inbox, Loader2, WifiOff } from "lucide-react";
import { Button } from "./Button";
import { Card } from "./Card";

export function LoadingState({ message = "Loading..." }: { message?: string }) {
  return (
    <Card className="flex flex-col items-center justify-center gap-3 py-10 text-center">
      <Loader2 className="h-7 w-7 animate-spin text-[#7C3F1D]" />
      <p className="text-sm font-medium text-[#575049]">{message}</p>
      <div className="mt-2 flex w-full max-w-xs flex-col gap-2">
        <div className="h-4 w-full animate-pulse rounded bg-[#E5DFD7]" />
        <div className="h-4 w-4/5 animate-pulse rounded bg-[#E5DFD7]" />
      </div>
    </Card>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <Card className="flex flex-col items-center justify-center gap-3 py-10 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F3EFEA] text-[#7C3F1D]">
        <Inbox className="h-6 w-6" />
      </div>
      <div className="max-w-sm space-y-1">
        <h3 className="text-base font-semibold text-[#181512]">{title}</h3>
        <p className="text-sm text-[#575049]">{description}</p>
      </div>
      {actionLabel && onAction ? (
        <Button variant="secondary" onClick={onAction} className="mt-2">
          {actionLabel}
        </Button>
      ) : null}
    </Card>
  );
}

export function ErrorState({
  title = "Something went wrong",
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <Card className="border-[#FCA5A5] bg-[#FEF2F2] p-5">
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#991B1B]" />
        <div className="flex-1 space-y-2">
          <h3 className="text-sm font-semibold text-[#991B1B]">{title}</h3>
          <p className="text-sm text-[#7F1D1D]">{message}</p>
          {onRetry ? (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Try Again
            </Button>
          ) : null}
        </div>
      </div>
    </Card>
  );
}

export function OfflineBanner() {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-[#CBD5E1] bg-[#F1F5F9] px-3 py-2 text-xs font-medium text-[#475569]">
      <WifiOff className="h-4 w-4 shrink-0" />
      <span>You are currently offline. Live sync and approvals require internet.</span>
    </div>
  );
}
