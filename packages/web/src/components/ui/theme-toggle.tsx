import { Monitor, Moon, Sun } from "lucide-react";
import { type MessageKey, useI18n } from "@/contexts/I18nContext";
import { useTheme } from "@/contexts/ThemeContext";
import { cn } from "@/lib/utils";

const OPTIONS = [
  { value: "light", label: "theme.light", icon: Sun },
  { value: "system", label: "theme.system", icon: Monitor },
  { value: "dark", label: "theme.dark", icon: Moon },
] as const;

export function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  const { t } = useI18n();
  return (
    <fieldset className="inline-flex items-center gap-0.5 rounded-md border border-border bg-background/60 p-0.5">
      <legend className="sr-only">{t("theme.label")}</legend>
      {OPTIONS.map(({ value, label, icon: Icon }) => {
        const active = theme === value;
        const id = `theme-${value}`;
        return (
          <div key={value} className="relative size-8">
            <input
              type="radio"
              id={id}
              name="theme"
              value={value}
              checked={active}
              onChange={() => setTheme(value)}
              className="peer sr-only"
              aria-label={t(label as MessageKey)}
            />
            <label
              htmlFor={id}
              title={t(label as MessageKey)}
              className={cn(
                "absolute inset-0 inline-flex size-8 cursor-pointer items-center justify-center rounded transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-ring/60",
                active
                  ? "bg-muted text-foreground"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/60",
              )}
            >
              <Icon className="size-4" />
            </label>
          </div>
        );
      })}
    </fieldset>
  );
}
