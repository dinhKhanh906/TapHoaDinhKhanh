// Tạo file .xlsx ngay trong trình duyệt, không cần thư viện.
import { esc } from "/common.js";

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
function crc32(bytes) { let c = ~0; for (const b of bytes) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; }

// Ghi zip không nén. Mỗi trường là [giá trị, số byte].
function zip(files) {
  const pack = (...fields) => Uint8Array.from(fields.flatMap(([v, n]) => Array.from({ length: n }, (_, i) => (v >>> (8 * i)) & 255)));
  const enc = new TextEncoder(), body = [], index = [];
  let offset = 0, indexSize = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = enc.encode(path), data = enc.encode(text);
    const meta = [[20, 2], [0x800, 2], [0, 2], [0, 2], [33, 2], [crc32(data), 4], [data.length, 4], [data.length, 4], [name.length, 2], [0, 2]];
    const local = pack([0x04034b50, 4], ...meta);
    const entry = pack([0x02014b50, 4], [20, 2], ...meta, [0, 2], [0, 2], [0, 2], [0, 4], [offset, 4]);
    body.push(local, name, data); index.push(entry, name);
    offset += local.length + name.length + data.length; indexSize += entry.length + name.length;
  }
  const count = index.length / 2;
  const end = pack([0x06054b50, 4], [0, 2], [0, 2], [count, 2], [count, 2], [indexSize, 4], [offset, 4], [0, 2]);
  return new Blob([...body, ...index, end], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export const TEXT = 0, NUMBER = 2, DATE = 3, WRAP = 4;
const HEADER = 1;
export const excelDay = ms => (ms + 7 * 36e5) / 864e5 + 25569;

function sheetXml({ cols, rows }) {
  const letter = i => String.fromCharCode(65 + i);
  const clean = s => esc(String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, ""));
  const cell = (v, r, c, style) => v === null || v === undefined || v === "" ? ""
    : typeof v === "number" ? `<c r="${letter(c)}${r}" s="${style}"><v>${v}</v></c>`
    : `<c r="${letter(c)}${r}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${clean(v)}</t></is></c>`;
  const all = [cols.map((c, i) => cell(c[0], 1, i, HEADER)), ...rows.map((row, j) => row.map((v, i) => cell(v, j + 2, i, cols[i][2])))];
  return `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c[1]}" customWidth="1"/>`).join("")}</cols><sheetData>${all.map((r, i) => `<row r="${i + 1}">${r.join("")}</row>`).join("")}</sheetData><autoFilter ref="A1:${letter(cols.length - 1)}${rows.length + 1}"/></worksheet>`;
}

// sheets: [{ name, cols: [[tiêu đề, độ rộng, kiểu]], rows }]
export function workbook(sheets) {
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const pkg = "http://schemas.openxmlformats.org/package/2006/", office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", type = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
  const xf = (fmt, font = 0, wrap = "") => `<xf numFmtId="${fmt}" fontId="${font}" fillId="${font * 2}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="top"${wrap}/></xf>`;
  const files = {
    "[Content_Types].xml": `<Types xmlns="${pkg}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${type}worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `<Relationships xmlns="${pkg}relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${office}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${pkg}relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${office}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${office}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet xmlns="${main}"><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy hh:mm"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF28513B"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5">${xf(0)}${xf(0, 1)}${xf(3)}${xf(164)}${xf(0, 0, ' wrapText="1"')}</cellXfs></styleSheet>`,
  };
  sheets.forEach((s, i) => { files[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(s); });
  return zip(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, head + v])));
}
