import { Link } from "wouter";
import { ArrowLeft, ArrowLeftRight } from "lucide-react";

export default function Requisites() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <nav className="border-b border-white/5 bg-background/80 backdrop-blur-md">
        <div className="max-w-3xl mx-auto px-6 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2" data-testid="link-home">
            <div className="w-8 h-8 rounded bg-primary/20 flex items-center justify-center border border-primary/30">
              <ArrowLeftRight className="w-4 h-4 text-primary" />
            </div>
            <span className="font-bold tracking-tight text-lg">PromptTranslate</span>
          </Link>
          <Link
            href="/"
            className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
            data-testid="link-back"
          >
            <ArrowLeft className="w-4 h-4" />
            На главную
          </Link>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto px-6 py-16 md:py-24">
        <h1 className="text-3xl md:text-4xl font-bold mb-10 tracking-tight" data-testid="text-page-title">
          Реквизиты
        </h1>

        <div className="rounded-2xl border border-white/5 bg-card overflow-hidden">
          <dl>
            {[
              { label: "Статус", value: "Плательщик налога на профессиональный доход (самозанятый)" },
              { label: "ФИО", value: "Коршунова Полина Александровна" },
              { label: "ИНН", value: "771817358053" },
            ].map((item, i) => (
              <div
                key={item.label}
                className={`grid grid-cols-1 sm:grid-cols-[240px_1fr] gap-1 sm:gap-6 px-6 py-5 ${
                  i !== 0 ? "border-t border-white/5" : ""
                }`}
              >
                <dt className="text-sm text-muted-foreground font-mono uppercase tracking-wide">{item.label}</dt>
                <dd className="text-base font-medium" data-testid={`text-requisite-${item.label.toLowerCase()}`}>
                  {item.value}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <p className="text-sm text-muted-foreground mt-8 leading-relaxed">
          Деятельность осуществляется в рамках специального налогового режима «Налог на профессиональный доход»
          в соответствии с Федеральным законом от 27.11.2018 № 422-ФЗ.
        </p>
      </main>
    </div>
  );
}
