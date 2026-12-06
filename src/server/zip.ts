/**
 * Kleiner ZIP-Schreiber für den Sammel-Download aus dem Archiv: schreibt Datei für Datei in einen Stream,
 * ohne das ganze Archiv im Speicher zu halten. Ohne ZIP64, also bis 4 GB und 65.535 Dateien.
 */
import zlib from 'zlib';
import type { Writable } from 'stream';

/** Grenzen des klassischen ZIP-Formats, mit etwas Luft */
export const ZIP_MAX_BYTES = 3.5 * 1024 ** 3;
export const ZIP_MAX_FILES = 60_000;

const UTF8_NAMES = 0x0800;

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

export class ZipWriter {
  private offset = 0;
  private readonly central: Buffer[] = [];
  private readonly names = new Set<string>();

  constructor(private readonly out: Writable) {}

  private write(chunk: Buffer): Promise<void> {
    this.offset += chunk.length;
    // Der Callback kommt, wenn der Teil geschrieben ist – oder mit Fehler, wenn die Verbindung weg ist
    return new Promise((resolve, reject) => this.out.write(chunk, err => (err ? reject(err) : resolve())));
  }

  /** Gleiche Namen bekommen „ (2)“, „ (3)“ … vor der Endung. */
  private uniqueName(name: string): string {
    let candidate = name;
    for (let n = 2; this.names.has(candidate.toLowerCase()); n++) {
      const dot = name.lastIndexOf('.');
      candidate = dot > name.lastIndexOf('/') ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`;
    }
    this.names.add(candidate.toLowerCase());
    return candidate;
  }

  async add(name: string, data: Buffer, modified = new Date()): Promise<void> {
    const nameBytes = Buffer.from(this.uniqueName(name), 'utf8');
    const deflated = zlib.deflateRawSync(data);
    // PDFs sind schon komprimiert: Wird es nicht kleiner, unverändert ablegen
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const crc = zlib.crc32(data);
    const { time, date } = dosDateTime(modified);
    const start = this.offset;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_NAMES, 6);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    await this.write(Buffer.concat([local, nameBytes]));
    await this.write(body);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(UTF8_NAMES, 8);
    entry.writeUInt16LE(stored ? 0 : 8, 10);
    entry.writeUInt16LE(time, 12);
    entry.writeUInt16LE(date, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(body.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(start, 42);
    this.central.push(Buffer.concat([entry, nameBytes]));
  }

  /** Inhaltsverzeichnis schreiben; danach ist das Archiv vollständig. */
  async finish(): Promise<void> {
    const start = this.offset;
    const directory = Buffer.concat(this.central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(this.central.length, 8);
    end.writeUInt16LE(this.central.length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(start, 16);
    await this.write(Buffer.concat([directory, end]));
  }
}
