import { useRef } from 'react';
import { Upload } from 'lucide-react';
import { Field, FieldTextarea } from '../../ui/Field';

/** UTF-8, bei Ersatzzeichen Latin-1; BOM wird entfernt. */
function decodeBuffer(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let text = new TextDecoder('utf-8').decode(bytes);
  if (text.includes('�')) text = new TextDecoder('iso-8859-1').decode(bytes);
  return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

export default function CsvUploadStep({ csvText, onCsvLoaded }: { csvText: string; onCsvLoaded: (text: string) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);

  function readFile(file: File) {
    const reader = new FileReader();
    reader.onload = (e) => onCsvLoaded(decodeBuffer(e.target?.result as ArrayBuffer));
    reader.readAsArrayBuffer(file);
  }

  return (
    <div className="space-y-4">
      <p className="text-[13px] text-text-2">Lade eine CSV-Datei hoch oder füge den Inhalt ein.</p>

      <div
        role="button"
        tabIndex={0}
        onClick={() => fileRef.current?.click()}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') fileRef.current?.click(); }}
        onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const file = e.dataTransfer.files?.[0];
          if (file) readFile(file);
        }}
        className="border-2 border-dashed border-border rounded-xl p-8 text-center cursor-pointer hover:border-accent/40 hover:bg-accent/3 transition-colors"
      >
        <Upload size={28} className="mx-auto text-text-3 mb-2" />
        <div className="text-[13px] font-medium text-text">CSV-Datei auswählen</div>
        <div className="text-[12px] text-text-3 mt-1">oder hierher ziehen</div>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,.txt"
          className="hidden"
          onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])}
        />
      </div>

      <Field label="Oder Inhalt einfügen">
        <FieldTextarea
          value={csvText}
          onChange={onCsvLoaded}
          placeholder="Kopfzeile und ein paar Zeilen einfügen…"
          className="h-32 text-[12px] font-mono"
        />
      </Field>
    </div>
  );
}
