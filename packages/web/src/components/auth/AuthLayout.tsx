import { ExternalLink, ScanText } from "lucide-react";
import type { ReactNode } from "react";
import { LanguageToggle } from "@/components/ui/language-toggle";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { useI18n } from "@/contexts/I18nContext";
import { APP_REPOSITORY } from "@/settings";

interface AuthLayoutProps {
  title: string;
  description: string;
  children: ReactNode;
  footer: ReactNode;
}

export function AuthLayout({ title, description, children, footer }: AuthLayoutProps) {
  const { t } = useI18n();
  return (
    <div className="relative flex min-h-screen flex-col bg-background">
      <header className="flex h-16 items-center justify-between border-b px-4 sm:px-6">
        <div className="flex items-center gap-3">
          <span className="flex size-8 items-center justify-center bg-foreground text-background">
            <ScanText className="size-4" />
          </span>
          <div>
            <p className="text-sm font-semibold leading-none">OcrPlane</p>
            <p className="mt-1 text-[10px] uppercase text-muted-foreground">
              {t("auth.documentApi")}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <LanguageToggle />
          <ThemeToggle />
        </div>
      </header>

      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <div className="w-full max-w-sm">
          <div className="mb-6">
            <p className="mb-2 text-xs font-semibold uppercase text-muted-foreground">
              {t("auth.secureAccess")}
            </p>
            <h1 className="text-2xl font-semibold">{title}</h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>
          </div>
          <div className="border bg-card p-5 sm:p-6">{children}</div>
          <div className="mt-5 text-center text-sm text-muted-foreground">{footer}</div>
        </div>
      </main>

      <footer className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t px-6 py-3 text-center text-[11px] text-muted-foreground">
        <span>{t("auth.secretNotice")}</span>
        <a
          href={APP_REPOSITORY.url}
          target="_blank"
          rel="noreferrer"
          aria-label={t("common.projectRepository")}
          title={APP_REPOSITORY.url}
          className="inline-flex max-w-full items-center gap-1 break-all underline underline-offset-4 hover:text-foreground"
        >
          <ExternalLink className="size-3" />
          {APP_REPOSITORY.url}
        </a>
      </footer>
    </div>
  );
}
