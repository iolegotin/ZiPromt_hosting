import { useState, useEffect } from "react";
import { Link } from "wouter";

const STORAGE_KEY = "ocg_cookie_consent";

export default function CookieBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    try {
      if (!localStorage.getItem(STORAGE_KEY)) {
        setVisible(true);
      }
    } catch {
      // localStorage недоступен
    }
  }, []);

  function accept() {
    try {
      localStorage.setItem(STORAGE_KEY, "accepted");
    } catch {
      // ignore
    }
    setVisible(false);
  }

  if (!visible) return null;

  return (
    <div
      role="dialog"
      aria-label="Уведомление об использовании cookie"
      className="fixed bottom-0 left-0 right-0 z-50 border-t border-white/10 bg-card/95 backdrop-blur-md shadow-2xl"
    >
      <div className="max-w-7xl mx-auto px-4 py-4 flex flex-col sm:flex-row items-start sm:items-center gap-4 justify-between">
        <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
          Мы используем файлы cookie для обеспечения работы сервиса, анализа трафика и улучшения пользовательского опыта.
          Продолжая использовать сайт, вы соглашаетесь с их применением.{" "}
          <Link href="/privacy" className="text-primary hover:underline whitespace-nowrap">
            Политика конфиденциальности
          </Link>
        </p>
        <div className="flex gap-3 shrink-0">
          <button
            onClick={accept}
            className="h-9 px-5 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:brightness-110 transition-all whitespace-nowrap"
          >
            Принять
          </button>
        </div>
      </div>
    </div>
  );
}
