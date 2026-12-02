import fs from 'node:fs';
import zlib from 'node:zlib';

export interface XlsxSheet {
  name: string;
  target: string;
  rows: string[][];
}

export interface XlsxWorkbook {
  sheets: XlsxSheet[];
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function unzipOoxmlEntries(buf: Buffer): Map<string, Buffer> {
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid XLSX archive: ZIP End of Central Directory record not found');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const files = new Map<string, Buffer>();
  let pos = cdOffset;

  for (let n = 0; n < totalEntries; n += 1) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error(`Invalid ZIP central directory signature at offset ${pos}`);
    }
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const fileName = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf-8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (fileName.endsWith('/')) continue;
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compressed = buf.subarray(dataStart, dataStart + compSize);

    if (method === 0) {
      files.set(fileName, Buffer.from(compressed));
    } else if (method === 8) {
      files.set(fileName, zlib.inflateRawSync(compressed));
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for entry ${fileName}`);
    }
  }

  return files;
}

function parseSharedStrings(xml: string): string[] {
  const strings: string[] = [];
  const siRegex = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
  let m: RegExpExecArray | null;
  while ((m = siRegex.exec(xml)) !== null) {
    const tRegex = /<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g;
    let combined = '';
    let tm: RegExpExecArray | null;
    while ((tm = tRegex.exec(m[1])) !== null) {
      combined += decodeXmlEntities(tm[1]);
    }
    strings.push(combined);
  }
  return strings;
}

function colRefToIndex(ref: string): number {
  const letters = ref.replace(/\d+$/, '').toUpperCase();
  let col = 0;
  for (let i = 0; i < letters.length; i += 1) {
    col = col * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, col - 1);
}

function cleanCellText(raw: string): string {
  return raw.replace(/\u00A0/g, ' ').replace(/\t/g, ' ').trim();
}

function parseWorksheetRows(xml: string, sharedStrings: string[]): string[][] {
  const rows: string[][] = [];
  const rowRegex = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  let rm: RegExpExecArray | null;

  while ((rm = rowRegex.exec(xml)) !== null) {
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cm: RegExpExecArray | null;

    while ((cm = cellRegex.exec(rm[1])) !== null) {
      const attrs = cm[1];
      const inner = cm[2] || '';
      const rMatch = /\br="([A-Z]+\d+)"/.exec(attrs);
      const tMatch = /\bt="([^"]+)"/.exec(attrs);
      const colIdx = rMatch ? colRefToIndex(rMatch[1]) : cells.length;
      const cellType = tMatch?.[1] || '';

      let val = '';
      if (cellType === 'inlineStr') {
        const tMatches = inner.match(/<t(?:\s+[^>]*)?>([\s\S]*?)<\/t>/g) || [];
        val = tMatches.map((t) => decodeXmlEntities(t.replace(/<\/?t[^>]*>/g, ''))).join('');
      } else {
        const rawV = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1] ?? '';
        if (cellType === 's') {
          val = sharedStrings[Number(rawV)] ?? '';
        } else if (cellType === 'b') {
          val = rawV === '1' ? 'TRUE' : 'FALSE';
        } else {
          val = decodeXmlEntities(rawV);
        }
      }

      cells[colIdx] = cleanCellText(val);
    }

    const normalized = Array.from({ length: cells.length }, (_, i) => cells[i] ?? '');
    while (normalized.length > 0 && normalized[normalized.length - 1] === '') {
      normalized.pop();
    }
    rows.push(normalized);
  }

  return rows;
}

/**
 * Reads an .xlsx workbook from a Buffer or file path using built-in Node.js zlib.
 */
export function readXlsxWorkbook(input: Buffer | string): XlsxWorkbook {
  const buf = Buffer.isBuffer(input) ? input : fs.readFileSync(input);
  const files = unzipOoxmlEntries(buf);

  const workbookXml = files.get('xl/workbook.xml')?.toString('utf-8');
  const relsXml = files.get('xl/_rels/workbook.xml.rels')?.toString('utf-8');
  if (!workbookXml || !relsXml) {
    throw new Error('Malformed XLSX workbook: missing xl/workbook.xml or workbook.xml.rels');
  }

  const sharedXml = files.get('xl/sharedStrings.xml')?.toString('utf-8') || '';
  const sharedStrings = sharedXml ? parseSharedStrings(sharedXml) : [];

  const relMap = new Map<string, string>();
  for (const m of relsXml.matchAll(/<Relationship\b([^>]+)\/>/g)) {
    const id = /Id="([^"]+)"/.exec(m[1])?.[1];
    const target = /Target="([^"]+)"/.exec(m[1])?.[1];
    if (id && target) {
      const normalized = target.replace(/^\/?/, '');
      relMap.set(id, normalized.startsWith('xl/') ? normalized : `xl/${normalized}`);
    }
  }

  const sheets: XlsxSheet[] = [];
  for (const m of workbookXml.matchAll(/<sheet\b([^>]+)\/>/g)) {
    const name = decodeXmlEntities(/name="([^"]+)"/.exec(m[1])?.[1] || '');
    const rId = /r:id="([^"]+)"/.exec(m[1])?.[1] || '';
    const target = relMap.get(rId) || '';
    const sheetXml = files.get(target)?.toString('utf-8');
    if (!name || !sheetXml) continue;
    sheets.push({
      name,
      target,
      rows: parseWorksheetRows(sheetXml, sharedStrings),
    });
  }

  return { sheets };
}

/**
 * Converts Excel serial date numbers (e.g. 45017 -> 2023-04-01) or common text dates to YYYY-MM-DD.
 * Returns empty string if input is blank or unrecognized (never fabricates dates).
 */
export function normalizeExcelDate(raw: string | number | null | undefined): string {
  const text = String(raw ?? '').trim();
  if (!text) return '';

  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    return text.slice(0, 10);
  }

  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/.exec(text);
  if (dmy) {
    const day = dmy[1].padStart(2, '0');
    const month = dmy[2].padStart(2, '0');
    const year = dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3];
    return `${year}-${month}-${day}`;
  }

  const serial = Number(text);
  if (Number.isFinite(serial) && serial >= 20000 && serial <= 90000) {
    // Excel epoch 1899-12-30 accounts for Excel's 1900 leap-year bug
    const epochMs = Date.UTC(1899, 11, 30);
    const date = new Date(epochMs + Math.round(serial) * 86_400_000);
    return date.toISOString().slice(0, 10);
  }

  const parsed = Date.parse(text);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }

  return '';
}

export interface ParsedCurrencyAmount {
  amount: number;
  signedAmount: number;
  foreignExpression: string;
}

/**
 * Parses numbers, signed amounts (-1000), and Tally multicurrency expressions ("35.40$=3540" -> 3540).
 */
export function parseExcelAmount(raw: string | number | null | undefined): ParsedCurrencyAmount {
  const text = cleanCellText(String(raw ?? ''));
  if (!text) {
    return { amount: 0, signedAmount: 0, foreignExpression: '' };
  }

  if (text.includes('=')) {
    const [fxSide, baseSide] = text.split('=');
    const cleanedBase = Number((baseSide || '').replace(/[^\d.-]/g, ''));
    const baseNum = Number.isFinite(cleanedBase) ? Number(cleanedBase.toFixed(2)) : 0;
    return {
      amount: Math.abs(baseNum),
      signedAmount: baseNum,
      foreignExpression: fxSide.trim(),
    };
  }

  const numeric = Number(text.replace(/[,₹$\s]/g, ''));
  if (!Number.isFinite(numeric)) {
    return { amount: 0, signedAmount: 0, foreignExpression: '' };
  }
  const rounded = Number(numeric.toFixed(2));
  return {
    amount: Math.abs(rounded),
    signedAmount: rounded,
    foreignExpression: '',
  };
}
