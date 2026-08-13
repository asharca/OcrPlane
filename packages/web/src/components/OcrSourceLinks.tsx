import { ExternalLink } from "lucide-react";
import { useI18n } from "@/contexts/I18nContext";
import { ocrSourceUrls } from "@/settings";

function SourceLink({ url, label }: { url: string; label: string }) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={`${label}: ${url}`}
      className="break-all text-foreground underline underline-offset-4"
    >
      {url}
      <ExternalLink className="ml-1 inline size-3" />
    </a>
  );
}

export function OcrSourceLinks({ providerId, model }: { providerId: string; model: string }) {
  const { t } = useI18n();
  const sources = ocrSourceUrls(providerId, model);
  if (!sources.provider) return null;

  return (
    <div className="mt-2 space-y-1 text-xs text-muted-foreground">
      <p>
        {t("upload.providerSource")}:{" "}
        <SourceLink
          url={sources.provider}
          label={`${t("upload.providerSource")} (${t("common.opensInNewTab")})`}
        />
      </p>
      {sources.model && (
        <p>
          {t("upload.modelSource")}:{" "}
          <SourceLink
            url={sources.model}
            label={`${t("upload.modelSource")} (${t("common.opensInNewTab")})`}
          />
        </p>
      )}
    </div>
  );
}
