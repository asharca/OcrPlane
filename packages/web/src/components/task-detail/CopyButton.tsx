import { Check, Copy } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/contexts/I18nContext";
import { cn } from "@/lib/utils";

export function CopyButton({ text, label }: { text: string; label?: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const handleCopy = () => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <Tooltip>
      <TooltipTrigger render={<span />}>
        <Button
          variant={copied ? "default" : "outline"}
          size="sm"
          className={cn(
            "h-9 gap-1 px-2 text-xs md:h-6 md:text-[11px]",
            copied && "bg-success text-success-foreground hover:bg-success/90",
          )}
          onClick={handleCopy}
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? t("task.copied") : label || t("common.copy")}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t("task.copyClipboard")}</TooltipContent>
    </Tooltip>
  );
}
