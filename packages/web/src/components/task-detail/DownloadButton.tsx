import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useI18n } from "@/contexts/I18nContext";

interface DownloadButtonProps {
  content: string;
  filename: string;
  label: string;
  mimeType: string;
}

export function DownloadButton({ content, filename, label, mimeType }: DownloadButtonProps) {
  const { t } = useI18n();
  const handleDownload = () => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    try {
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  return (
    <Tooltip>
      <TooltipTrigger render={<span />}>
        <Button
          variant="outline"
          size="sm"
          className="h-9 gap-1 px-2 text-xs md:h-6 md:text-[11px]"
          onClick={handleDownload}
        >
          <Download className="h-3 w-3" />
          {label}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t("task.downloadAsFile")}</TooltipContent>
    </Tooltip>
  );
}
