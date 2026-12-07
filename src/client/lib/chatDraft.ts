/**
 * Übergibt einen Text aus der Suche in der Kopfzeile an das Eingabefeld des KI-Assistenten. Die Suche
 * öffnet dafür eine neue Unterhaltung; deren Eingabefeld holt den Text beim Einhängen ab.
 */
let pending = '';

export function offerChatDraft(text: string) {
  pending = text;
}

/** Wartender Text, ohne ihn zu verbrauchen (darf beim Rendern aufgerufen werden) */
export const peekChatDraft = (): string => pending;

/** Der Assistent hat den Text übernommen. */
export function clearChatDraft() {
  pending = '';
}
