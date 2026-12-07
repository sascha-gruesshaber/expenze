/**
 * Übergibt einen Text aus der Suche in der Kopfzeile an das Eingabefeld des KI-Assistenten.
 * Ist der Assistent schon offen, bekommt er ihn als Ereignis; sonst holt er ihn beim Öffnen ab.
 */
const EVENT = 'chat:draft';
let pending = '';

export function offerChatDraft(text: string) {
  pending = text;
  window.dispatchEvent(new CustomEvent(EVENT));
}

/** Wartender Text, ohne ihn zu verbrauchen (darf beim Rendern aufgerufen werden) */
export const peekChatDraft = (): string => pending;

/** Der Assistent hat den Text übernommen. */
export function clearChatDraft() {
  pending = '';
}

export function onChatDraft(handler: () => void): () => void {
  window.addEventListener(EVENT, handler);
  return () => window.removeEventListener(EVENT, handler);
}
