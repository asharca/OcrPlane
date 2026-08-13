import { FileUp, Loader2, Upload } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useDropzone } from "react-dropzone";
import { useNavigate } from "react-router-dom";
import { OcrSourceLinks } from "@/components/OcrSourceLinks";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState } from "@/components/ui/error-state";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { type Locale, useI18n } from "@/contexts/I18nContext";
import { getOcrOptions, type OcrOptions, type OcrProviderOption, uploadFile } from "../api.ts";
import { BACKENDS, localizedOptionLabel, OCR_PROVIDERS } from "../settings.ts";

type CatalogError = {
  message: string;
  fallback: "upload.noProviders" | "upload.optionsFailed";
};

function modelsFor(provider: OcrProviderOption): string[] {
  if (provider.models?.length) return provider.models;
  if (provider.id === "mineru") return BACKENDS.map((backend) => backend.value);
  return provider.default_model ? [provider.default_model] : [];
}

function defaultModelFor(catalog: OcrOptions, provider: OcrProviderOption): string {
  return (
    provider.default_model ||
    (provider.id === catalog.default_provider ? catalog.default_model : undefined) ||
    modelsFor(provider)[0] ||
    ""
  );
}

function providerLabel(provider: OcrProviderOption, locale: Locale): string {
  const knownProvider = OCR_PROVIDERS.find((option) => option.value === provider.id);
  return knownProvider ? localizedOptionLabel(knownProvider, locale) : provider.label;
}

function modelLabel(providerId: string, model: string, locale: Locale): string {
  if (providerId !== "mineru") return model;
  const backend = BACKENDS.find((option) => option.value === model);
  return backend ? localizedOptionLabel(backend, locale) : model;
}

export default function UploadPage() {
  const { locale, t } = useI18n();
  const navigate = useNavigate();
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [catalog, setCatalog] = useState<OcrOptions | null>(null);
  const [catalogError, setCatalogError] = useState<CatalogError | null>(null);
  const [selectedProvider, setSelectedProvider] = useState("");
  const [selectedModel, setSelectedModel] = useState("");

  const loadCatalog = useCallback(async () => {
    setCatalogError(null);
    try {
      const next = await getOcrOptions();
      const provider =
        next.providers.find((option) => option.id === next.default_provider) || next.providers[0];
      if (!provider) {
        setCatalog(next);
        setSelectedProvider("");
        setSelectedModel("");
        setCatalogError({ message: "", fallback: "upload.noProviders" });
        return;
      }
      setCatalog(next);
      setSelectedProvider(provider.id);
      setSelectedModel(defaultModelFor(next, provider));
    } catch (err) {
      setCatalogError({
        message: err instanceof Error ? err.message : "",
        fallback: "upload.optionsFailed",
      });
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  const provider = catalog?.providers.find((option) => option.id === selectedProvider);
  const models = provider ? modelsFor(provider) : [];

  const changeProvider = (providerId: string) => {
    if (!catalog) return;
    const next = catalog.providers.find((option) => option.id === providerId);
    if (!next) return;
    setSelectedProvider(next.id);
    setSelectedModel(defaultModelFor(catalog, next));
  };

  const onDrop = useCallback(
    async (files: File[]) => {
      if (files.length === 0) return;
      setUploading(true);
      setError("");
      try {
        const result = await uploadFile(files[0], {
          ocr_provider: selectedProvider,
          ocr_model: selectedModel.trim(),
        });
        navigate(`/task/${result.id}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : t("upload.failed"));
      } finally {
        setUploading(false);
      }
    },
    [navigate, selectedModel, selectedProvider, t],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      "application/pdf": [".pdf"],
      "image/*": [".png", ".jpg", ".jpeg", ".jp2", ".webp", ".tiff", ".bmp", ".gif"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
      "application/vnd.ms-excel": [".xls"],
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
      "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],
    },
    multiple: false,
    disabled: uploading || !catalog || !selectedProvider || !selectedModel.trim(),
  });

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6">
      <header className="border-b pb-5">
        <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
          {t("upload.eyebrow")}
        </p>
        <div className="flex items-center gap-3">
          <div className="flex size-9 items-center justify-center bg-foreground text-background">
            <FileUp className="size-4" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold">{t("upload.title")}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{t("upload.description")}</p>
          </div>
        </div>
      </header>

      {catalogError !== null ? (
        <ErrorState
          title={t("upload.optionsUnavailable")}
          description={catalogError.message || t(catalogError.fallback)}
          retry={loadCatalog}
        />
      ) : (
        <Card>
          <CardContent className="grid gap-5 py-5 sm:grid-cols-2">
            <FormField
              label={t("upload.provider")}
              htmlFor="upload-ocr-provider"
              hint={t("upload.providerHint")}
            >
              <Select
                value={selectedProvider}
                onValueChange={(value) => value && changeProvider(value)}
                disabled={!catalog || uploading}
              >
                <SelectTrigger id="upload-ocr-provider" className="w-full">
                  <SelectValue
                    placeholder={
                      catalog ? t("upload.chooseProvider") : t("upload.loadingProviders")
                    }
                  >
                    {provider ? providerLabel(provider, locale) : undefined}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {catalog?.providers.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {providerLabel(option, locale)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FormField>

            <FormField
              label={t("upload.model")}
              htmlFor="upload-ocr-model"
              hint={provider?.allow_custom_model ? t("upload.modelHint") : undefined}
              error={provider && !selectedModel.trim() ? t("upload.modelRequired") : undefined}
            >
              {provider?.allow_custom_model ? (
                <>
                  <Input
                    id="upload-ocr-model"
                    list="upload-ocr-model-options"
                    value={selectedModel}
                    onChange={(event) => setSelectedModel(event.target.value)}
                    disabled={uploading}
                    placeholder={t("upload.modelName")}
                  />
                  <datalist id="upload-ocr-model-options">
                    {models.map((model) => (
                      <option key={model} value={model} />
                    ))}
                  </datalist>
                </>
              ) : (
                <Select
                  value={selectedModel}
                  onValueChange={(value) => value && setSelectedModel(value)}
                  disabled={!provider || uploading}
                >
                  <SelectTrigger id="upload-ocr-model" className="w-full">
                    <SelectValue placeholder={t("upload.chooseModel")}>
                      {selectedModel
                        ? modelLabel(provider?.id || "", selectedModel, locale)
                        : undefined}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {models.map((model) => (
                      <SelectItem key={model} value={model}>
                        {modelLabel(provider?.id || "", model, locale)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
              <OcrSourceLinks providerId={selectedProvider} model={selectedModel.trim()} />
            </FormField>
          </CardContent>
        </Card>
      )}

      <Card
        className={`
          cursor-pointer transition-all duration-200
          ${isDragActive ? "border-primary bg-primary/5 ring-2 ring-primary/20" : "border-dashed hover:border-primary/50 hover:bg-muted/50"}
          ${uploading || !catalog ? "opacity-60 cursor-not-allowed" : ""}
        `}
      >
        <CardContent {...getRootProps({ "aria-label": t("upload.dropAria") })} className="py-16">
          <input {...getInputProps()} />
          <div className="flex flex-col items-center gap-4">
            {uploading ? (
              <div role="status" aria-live="polite" className="flex flex-col items-center gap-4">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
                  <Loader2 className="h-7 w-7 text-primary animate-spin" />
                </div>
                <div className="text-center">
                  <p className="font-medium">{t("upload.uploading")}</p>
                  <p className="text-sm text-muted-foreground mt-1">{t("upload.wait")}</p>
                </div>
              </div>
            ) : isDragActive ? (
              <>
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-primary/10">
                  <Upload className="h-7 w-7 text-primary" />
                </div>
                <p className="text-lg font-medium">{t("upload.dropHere")}</p>
              </>
            ) : (
              <>
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-muted">
                  <Upload className="h-7 w-7 text-muted-foreground" />
                </div>
                <div className="text-center">
                  <p className="font-medium">{t("upload.dragDrop")}</p>
                  <p className="text-sm text-muted-foreground mt-1">{t("upload.browse")}</p>
                </div>
              </>
            )}
          </div>
        </CardContent>
      </Card>

      {error && <ErrorState className="mt-4" title={t("upload.failed")} description={error} />}
    </div>
  );
}
