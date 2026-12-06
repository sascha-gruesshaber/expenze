import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { Notice } from './ui/Notice';

/** Hinweis „erst einen KI-Anbieter einrichten“ mit Link zum Tab „KI“ der Einstellungen. */
export function AiSetupHint({ what, children, className }: { what: string; children?: ReactNode; className?: string }) {
  return (
    <Notice tone="warn" className={className}>
      Für {what} richte zuerst einen KI-Anbieter in den{' '}
      <Link to="/settings" search={{ tab: 'ai' }} className="underline font-medium">Einstellungen</Link> ein.
      {children && <> {children}</>}
    </Notice>
  );
}
