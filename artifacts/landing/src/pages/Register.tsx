import { useState, useEffect } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { Zap } from "lucide-react";

export default function Register() {
  const { register } = useAuth();
  const [, setLocation] = useLocation();
  const [firstName, setFirstName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [agreedToTerms, setAgreedToTerms] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [refCode, setRefCode] = useState<string | undefined>(undefined);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ref = params.get("ref");
    if (ref) setRefCode(ref);
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!agreedToTerms) {
      setError("Необходимо принять условия использования для продолжения.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      await register(email, password, firstName || undefined, refCode);
      setLocation("/dashboard");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Ошибка регистрации");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex items-center justify-center px-4">
      <div className="w-full max-w-md">
        <a href="/" className="flex items-center gap-2 justify-center mb-8">
          <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
            <Zap className="w-4 h-4 text-primary" />
          </div>
          <span className="font-bold tracking-tight text-lg">ZiPromt</span>
        </a>

        <div className="bg-card border border-white/5 rounded-2xl p-8">
          <h1 className="text-2xl font-bold mb-2">Создать аккаунт</h1>
          <p className="text-muted-foreground text-sm mb-6">
            150 переводов бесплатно — без карты
          </p>

          {refCode && (
            <div className="mb-5 px-4 py-2.5 rounded-lg bg-primary/10 border border-primary/20 text-xs text-primary">
              Вас пригласил друг — вы регистрируетесь по реферальной ссылке
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium mb-1.5">Имя (необязательно)</label>
              <input
                type="text"
                autoComplete="given-name"
                value={firstName}
                onChange={e => setFirstName(e.target.value)}
                className="w-full h-11 px-4 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors"
                placeholder="Иван"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5">Email</label>
              <input
                type="email"
                autoComplete="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                className="w-full h-11 px-4 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors"
                placeholder="you@example.com"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5">Пароль</label>
              <input
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={e => setPassword(e.target.value)}
                required
                minLength={8}
                className="w-full h-11 px-4 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors"
                placeholder="Минимум 8 символов"
              />
            </div>

            <label className="flex items-start gap-3 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={agreedToTerms}
                onChange={e => setAgreedToTerms(e.target.checked)}
                className="mt-0.5 w-4 h-4 shrink-0 cursor-pointer accent-primary"
                data-testid="checkbox-terms"
              />
              <span className="text-xs text-muted-foreground leading-relaxed">
                Я прочитал(-а) и соглашаюсь с{" "}
                <a href="/privacy" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                  политикой конфиденциальности
                </a>
                ,{" "}
                <a href="/offer" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                  публичной офертой
                </a>{" "}
                и{" "}
                <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                  пользовательским соглашением
                </a>
              </span>
            </label>

            {error && (
              <p className="text-sm text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg px-4 py-2.5">{error}</p>
            )}

            <button
              type="submit"
              disabled={loading || !agreedToTerms}
              className="w-full h-11 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:brightness-110 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {loading ? "Создаём аккаунт..." : "Создать аккаунт"}
            </button>
          </form>

          <p className="text-center text-sm text-muted-foreground mt-6">
            Уже есть аккаунт?{" "}
            <a href="/login" className="text-primary hover:underline font-medium">
              Войти
            </a>
          </p>
        </div>
      </div>
    </div>
  );
}
