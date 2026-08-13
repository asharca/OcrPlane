import { Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/contexts/I18nContext";

export function LanguageToggle() {
  const { locale, setLocale, t } = useI18n();
  const nextLocale = locale === "en" ? "zh-CN" : "en";
  const nextLanguage = nextLocale === "en" ? t("language.english") : t("language.chinese");
  const label = t("language.switchTo", { language: nextLanguage });

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-9 gap-1.5 px-2"
      aria-label={label}
      title={label}
      onClick={() => setLocale(nextLocale)}
    >
      <Languages className="size-4" />
      <span className="text-xs font-medium">{locale === "en" ? "中文" : "EN"}</span>
    </Button>
  );
}
