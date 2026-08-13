import { AlertCircle, UserPlus } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useI18n } from "@/contexts/I18nContext";
import { useFormSubmit } from "@/hooks/use-form-submit";

export default function RegisterPage() {
  const { t } = useI18n();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [name, setName] = useState("");
  const { register } = useAuth();
  const navigate = useNavigate();
  const { loading, error, submit } = useFormSubmit();

  const onSubmit = submit(async () => {
    if (password !== confirmPassword) throw new Error(t("auth.passwordMismatch"));
    if (password.length < 8) throw new Error(t("auth.passwordTooShort"));
    await register(email, password, name);
    navigate("/", { replace: true });
  });

  return (
    <AuthLayout
      title={t("auth.createAccount")}
      description={t("auth.createDescription")}
      footer={
        <>
          {t("auth.alreadyRegistered")}{" "}
          <Link to="/login" className="font-medium text-foreground underline underline-offset-4">
            {t("auth.signIn")}
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <FormField label={t("auth.nameOptional")} htmlFor="name">
          <Input
            id="name"
            type="text"
            autoComplete="name"
            placeholder={t("auth.yourName")}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
        <FormField label={t("auth.email")} htmlFor="email">
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />
        </FormField>
        <FormField label={t("auth.password")} htmlFor="password" hint={t("auth.atLeastEight")}>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            placeholder={t("auth.createPassword")}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={8}
            required
          />
        </FormField>
        <FormField label={t("auth.confirmPassword")} htmlFor="confirm-password">
          <Input
            id="confirm-password"
            type="password"
            autoComplete="new-password"
            placeholder={t("auth.repeatPassword")}
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            minLength={8}
            required
          />
        </FormField>
        {error && (
          <div className="flex items-start gap-2 text-sm text-destructive" role="alert">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        <Button type="submit" className="h-9 w-full" loading={loading}>
          {!loading && <UserPlus />}
          {t("auth.createAccount")}
        </Button>
      </form>
    </AuthLayout>
  );
}
