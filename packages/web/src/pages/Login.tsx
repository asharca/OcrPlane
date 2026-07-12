import { AlertCircle, LogIn } from "lucide-react";
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/AuthContext";
import { useFormSubmit } from "@/hooks/use-form-submit";

interface LoginLocationState {
  from?: { pathname?: string };
}

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { login } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { loading, error, submit } = useFormSubmit();

  const onSubmit = submit(async () => {
    await login(email, password);
    const state = location.state as LoginLocationState | null;
    navigate(state?.from?.pathname || "/", { replace: true });
  });

  return (
    <AuthLayout
      title="Sign in"
      description="Use your account to manage API credentials and access permitted operations."
      footer={
        <>
          Need an account?{" "}
          <Link to="/register" className="font-medium text-foreground underline underline-offset-4">
            Create one
          </Link>
        </>
      }
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <FormField label="Email" htmlFor="email">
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
        <FormField label="Password" htmlFor="password">
          <Input
            id="password"
            type="password"
            autoComplete="current-password"
            placeholder="Enter your password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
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
          {!loading && <LogIn />}
          Sign in
        </Button>
      </form>
    </AuthLayout>
  );
}
