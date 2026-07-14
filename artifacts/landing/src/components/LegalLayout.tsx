import { Link } from "wouter";
import { ArrowLeft } from "lucide-react";
import ZipperPullIcon from "./ZipperPullIcon";
import type { ReactNode } from "react";

interface Section {
  title: string;
  body: string[];
}

interface LegalLayoutProps {
  title: string;
  updatedAt: string;
  sections: Section[];
}

const URL_REGEX = /(https?:\/\/[^\s,;]+)/g;

function renderWithLinks(text: string): ReactNode {
  const parts = text.split(URL_REGEX);
  return parts.map((part, i) =>
    part.startsWith("http://") || part.startsWith("https://") ? (
      <a
        key={i}
        href={part}
        target="_blank"
        rel="noopener noreferrer"
        className="text-primary hover:underline break-all"
      >
        {part}
      </a>
    ) : (
      part
    ),
  );
}

export default function LegalLayout({ title, updatedAt, sections }: LegalLayoutProps) {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <nav className="border-b border-white/5 bg-background/80 backdrop-blur-md">
        <div className="max-w-3xl mx-auto px-6 h-16 flex items-center justify-between">
          <Link href="/" className="flex items-center gap-2" data-testid="link-home">
            <div className="w-8 h-8 rounded bg-primary/20 flex items-center justify-center border border-primary/30">
              <ZipperPullIcon className="w-4 h-4 text-primary" />
            </div>
            <span className="font-bold tracking-tight text-lg">ZiPromt</span>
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
        <h1 className="text-3xl md:text-4xl font-bold mb-2 tracking-tight" data-testid="text-page-title">
          {title}
        </h1>
        <p className="text-sm text-muted-foreground mb-12">Дата последнего обновления: {updatedAt}</p>

        <div className="space-y-10">
          {sections.map((section) => (
            <section key={section.title} data-testid={`section-${section.title.split(".")[0]}`}>
              <h2 className="text-xl font-bold mb-4">{section.title}</h2>
              <div className="space-y-3">
                {section.body.map((paragraph, i) => (
                  <p key={i} className="text-muted-foreground leading-relaxed">
                    {renderWithLinks(paragraph)}
                  </p>
                ))}
              </div>
            </section>
          ))}
        </div>
      </main>
    </div>
  );
}
