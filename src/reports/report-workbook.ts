import { strToU8, zipSync } from 'fflate';
import type { ReportResult, ReportTable } from './professional-data';

const contentTypes = 'http://schemas.openxmlformats.org/package/2006/content-types';
const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
const docRelationships = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const spreadsheet = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

function xml(value: string) {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replace(/[<>&"']/g, char => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' } as Record<string,string>)[char]);
}

function excelColumn(index: number) {
  let label = '';
  for (let value = index + 1; value > 0; value = Math.floor((value - 1) / 26)) {
    label = String.fromCharCode(65 + (value - 1) % 26) + label;
  }
  return label;
}

function sheet(table: ReportTable) {
  const data = [table.headers, ...table.rows].map((row, index) => `<row r="${index + 1}">${row.map((value, column) => {
    const ref = excelColumn(column) + (index + 1);
    return typeof value === 'number' && Number.isFinite(value)
      ? `<c r="${ref}"><v>${value}</v></c>`
      : `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(String(value ?? ''))}</t></is></c>`;
  }).join('')}</row>`).join('');
  return `<worksheet xmlns="${spreadsheet}"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews><sheetData>${data}</sheetData></worksheet>`;
}

export function reportWorkbook(result: ReportResult) {
  const tables = [['الملخص', result.summary], ...(result.detail ? [['التفاصيل', result.detail]] : []),
    ...(result.evidence ? [[result.evidence.sheetName || 'المستندات المكونة', result.evidence]] : [])] as [string,ReportTable][];
  const files: Record<string, string> = {
    '[Content_Types].xml': `<Types xmlns="${contentTypes}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${tables.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${docRelationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${spreadsheet}" xmlns:r="${docRelationships}"><bookViews><workbookView/></bookViews><sheets>${tables.map(([name], i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${relationships}">${tables.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${docRelationships}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>`,
  };
  tables.forEach(([,table], index) => files[`xl/worksheets/sheet${index + 1}.xml`] = sheet(table));
  return zipSync(Object.fromEntries(Object.entries(files).map(([path, body]) => [path, strToU8(declaration + body)])));
}
