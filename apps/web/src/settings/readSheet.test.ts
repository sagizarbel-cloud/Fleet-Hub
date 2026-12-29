import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import ExcelJS from 'exceljs';
import { guessMapping, IMPORT_FIELDS, type ImportTarget } from '@fleet-hub/shared';
import {
  atHeaderRow,
  decodeText,
  fromBlocks,
  readCsv,
  readTableFile,
  readWorkbook,
} from './readSheet';

const SAMPLES = '../../docs/samples';
const SAMPLE_TARGETS: Record<string, ImportTarget> = {
  'fleet-list': 'vehicles',
  'service-log': 'service',
  malfunctions: 'malfunctions',
  fluids: 'fluids',
  fuel: 'fuel',
  movements: 'movements',
  inspections: 'inspections',
  notes: 'notes',
  equipment: 'equipment',
};
const load = (file: string) => {
  const b = readFileSync(`${SAMPLES}/${file}.xlsx`);
  return readWorkbook(b.buffer.slice(b.byteOffset, b.byteOffset + b.length) as ArrayBuffer);
};

describe('readWorkbook', () => {
  it('reads headers, dates, formulas and rich text, keeping blank rows in place', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Fuel');
    ws.addRow([]);
    ws.addRow(['כלי', 'תאריך', 'ליטרים', 'הערות']);
    ws.addRow([
      'EX-1',
      new Date(Date.UTC(2026, 8, 1)),
      180,
      { richText: [{ text: 'full ' }, { text: 'tank' }] },
    ]);
    ws.addRow([]);
    ws.addRow(['EX-2', '08/09/2026', { formula: '100+75', result: 175 }, '  ']);
    wb.addWorksheet('Empty');
    const data = (await wb.xlsx.writeBuffer()) as ArrayBuffer;

    const [fuel, empty] = await readWorkbook(data);
    expect(fuel).toMatchObject({
      name: 'Fuel',
      headerRow: 2,
      headers: ['כלי', 'תאריך', 'ליטרים', 'הערות'],
    });
    expect(fuel!.rows).toEqual([
      ['EX-1', '2026-09-01', 180, 'full tank'],
      [null, null, null, null],
      ['EX-2', '08/09/2026', 175, null],
    ]);
    expect(empty).toMatchObject({ name: 'Empty', headers: [], rows: [], cut: 0 });
  });

  it('finds the headers under a merged title, and can read the sheet from another row', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('List');
    ws.addRow(['Fleet list 2026']);
    ws.mergeCells(1, 1, 1, 4);
    ws.addRow([]);
    ws.addRow(['Unit', 'Type', 'Make', 'Model']);
    ws.addRow(['EX-1', 'Excavator', 'Test', 'X1']);
    const [list] = await readWorkbook((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    expect(list).toMatchObject({ headerRow: 3, headers: ['Unit', 'Type', 'Make', 'Model'] });
    expect(list!.rows).toEqual([['EX-1', 'Excavator', 'Test', 'X1']]);
    expect(list!.headerChoices).toEqual([1, 3, 4]);
    const fromTop = atHeaderRow(list!, 1);
    expect(fromTop.headers[0]).toBe('Fleet list 2026');
    expect(fromTop.rows).toHaveLength(3);
  });
});

describe('a real fleet workbook (2026-12-29, made-up values)', () => {
  it('opens even when a formula left text in a date-formatted cell', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Card');
    ws.addRow(['Unit', 'Test until']);
    ws.addRow(['FS1', { formula: 'IFERROR(1/0,"-")', result: '-' }]);
    ws.getCell('B2').numFmt = 'dd/mm/yy';
    const data = (await wb.xlsx.writeBuffer()) as ArrayBuffer;
    const [card] = await readWorkbook(data);
    expect(card!.rows[0]![0]).toBe('FS1');
  });

  it('passes over an older, shorter header row above the real one', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Faults');
    ws.addRow(['כלי', 'תאריך', 'תיאור תקלה']);
    ws.addRow(['מזהה תקלה', 'תאריך פתיחה', 'מזהה כלי', 'תיאור תקלה', 'סטטוס']);
    ws.addRow(['F-1', '23/11/2026', 'FS1', 'Test fault', 'בטיפול']);
    const [faults] = await readWorkbook((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    expect(faults!.headerRow).toBe(2);
    expect(guessMapping('malfunctions', faults!.headers, faults!.rows)).toMatchObject({
      serial: 2,
      reportedAt: 1,
      description: 3,
      state: 4,
    });
  });
});

describe('a log kept in blocks, one column per vehicle (made-up values)', () => {
  it('becomes one row per entry and vehicle, with the labels as headers', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Service log');
    ws.addRow(['No.', 'Details', 'FS1 - Loader', 'FS2 - Digger', 'Notes']);
    ws.addRow(['Service 1', 'Type', 'Service 500', null]);
    ws.addRow([null, 'Date', '02/11/26', null]);
    ws.addRow([null, 'Hours', 500, null]);
    ws.addRow(['Service 2', 'Type', 'Service 1000', 'Repair']);
    ws.addRow([null, 'Date', '16/12/26', '01/12/26']);
    ws.addRow([null, 'Hours', 1000, null]);
    const [sheet] = await readWorkbook((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    const flat = fromBlocks(sheet!, 'Vehicle')!;
    expect(flat.headers).toEqual(['Vehicle', 'No.', 'Type', 'Date', 'Hours']);
    expect(flat.rows).toEqual([
      ['FS1', 'Service 1', 'Service 500', '02/11/26', 500],
      ['FS1', 'Service 2', 'Service 1000', '16/12/26', 1000],
      ['FS2', 'Service 2', 'Repair', '01/12/26', null],
    ]);
    expect(flat.sourceRows).toEqual([2, 5, 5]);
    expect(guessMapping('service', flat.headers, flat.rows)).toMatchObject({ serial: 0, date: 3 });
  });

  it('leaves an ordinary sheet alone', async () => {
    const [fuel] = await load('fuel');
    expect(fromBlocks(fuel!, 'Vehicle')).toBeNull();
  });
});

describe('the sample sheets in docs/samples', () => {
  for (const [file, target] of Object.entries(SAMPLE_TARGETS))
    it(`${file}: every sheet's headers are found and its must-have columns matched`, async () => {
      for (const sheet of await load(file)) {
        expect(sheet.rows.length, sheet.name).toBeGreaterThan(0);
        const mapping = guessMapping(target, sheet.headers);
        for (const f of IMPORT_FIELDS[target].filter((x) => x.required)) {
          // A vehicle list only must have its serial: the rest can come from the fleet.
          if (target === 'vehicles' && f.key !== 'serial') continue;
          expect(mapping[f.key], `${sheet.name}: ${f.key}`).not.toBeNull();
        }
      }
    });
});

describe('readCsv', () => {
  const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

  it('reads quoted cells, a BOM and a title row above the headers', () => {
    const csv =
      '\uFEFFצי כלים 2026\r\nמספר,שם,"הערות, כלליות"\r\nEX-1,"מחפר ""גדול""","שורה\nשנייה"\r\n\r\nEX-2,טרקטור,\r\n';
    const [s] = readCsv(bytes(csv), 'fleet.csv');
    expect(s!.name).toBe('fleet');
    expect(s!.headerRow).toBe(2);
    expect(s!.headers).toEqual(['מספר', 'שם', 'הערות, כלליות']);
    expect(s!.rows).toEqual([
      ['EX-1', 'מחפר "גדול"', 'שורה\nשנייה'],
      [null, null, null],
      ['EX-2', 'טרקטור', null],
    ]);
  });

  it('finds semicolon and tab separators', () => {
    expect(readCsv(bytes('a;b;c\n1;2,5;3\n'), 'x.csv')[0]!.rows).toEqual([['1', '2,5', '3']]);
    expect(readCsv(bytes('a\tb\n1\t2\n'), 'x.txt')[0]!.headers).toEqual(['a', 'b']);
  });

  it('reads Excel’s plain Hebrew CSV (Windows-1255)', () => {
    // "כלי,תאריך" then "EX-1,01/09/2026" in Windows-1255.
    const he = [0xeb, 0xec, 0xe9, 0x2c, 0xfa, 0xe0, 0xf8, 0xe9, 0xea];
    const data = new Uint8Array([...he, 0x0a, ...new TextEncoder().encode('EX-1,01/09/2026\n')]);
    expect(decodeText(data.buffer)).toMatch(/^כלי,תאריך\n/);
    const [s] = readCsv(data.buffer, 'fuel.csv');
    expect(s!.headers).toEqual(['כלי', 'תאריך']);
    expect(s!.rows).toEqual([['EX-1', '01/09/2026']]);
  });

  it('picks the reader by file name', async () => {
    const file = (name: string, data: ArrayBuffer) => ({ name, arrayBuffer: async () => data });
    const [s] = await readTableFile(file('list.CSV', bytes('serial,name\nEX-1,a\n')));
    expect(s!.headers).toEqual(['serial', 'name']);
  });
});
