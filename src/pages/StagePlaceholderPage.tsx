import { Link } from "react-router-dom";
import { Construction } from "lucide-react";
import { Card } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { StatusBadge } from "@/components/ui/StatusBadge";

export function StagePlaceholderPage({
  title,
  stageLabel,
  description,
}: {
  title: string;
  stageLabel: string;
  description: string;
}) {
  return (
    <Card className="flex flex-col items-start gap-4 p-6">
      <div className="flex items-center gap-2">
        <Construction className="h-5 w-5 text-[#7C3F1D]" />
        <StatusBadge label={stageLabel} tone="warning" />
      </div>
      <div className="space-y-1">
        <h1 className="text-xl font-bold text-[#181512]">{title}</h1>
        <p className="text-sm text-[#575049]">{description}</p>
      </div>
      <Link to="/">
        <Button variant="outline" size="sm">
          Back to Overview
        </Button>
      </Link>
    </Card>
  );
}
