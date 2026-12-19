import { Network } from 'lucide-react';
import { useI18n } from '../../i18n';

export function MindMapPage() {
  const { messages } = useI18n();

  return (
    <div className="h-full overflow-auto bg-oc-sidebar/40 p-6">
      <section className="mx-auto max-w-3xl rounded-2xl border border-oc-border bg-oc-bg p-8 shadow-sm">
        <div className="mb-4 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-oc-accent/15 text-oc-accent">
            <Network className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-oc-text">{messages.mindmap.title}</h1>
            <p className="text-sm text-oc-muted">{messages.mindmap.subtitle}</p>
          </div>
        </div>

        <ul className="list-disc space-y-2 pl-5 text-sm text-oc-muted">
          <li>
            {messages.mindmap.bullet1Before}{' '}
            <code className="rounded bg-oc-elevated px-1.5 py-0.5 text-xs text-oc-text">
              .xmind
            </code>{' '}
            {messages.mindmap.bullet1After}
          </li>
          <li>{messages.mindmap.bullet2}</li>
          <li>{messages.mindmap.bullet3}</li>
        </ul>
      </section>
    </div>
  );
}
