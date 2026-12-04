import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

export type SpreadsheetRow = Record<string, string>;

const XLSX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function escapeXml(value: string) {
  return value.replace(/[&<>\"']/g, (character) => {
    switch (character) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&apos;";
    }
  });
}

function parseXml(content: Uint8Array, label: string) {
  const document = new DOMParser().parseFromString(strFromU8(content), "application/xml");
  if (document.querySelector("parsererror")) {
    throw new Error(`${label} 格式无法识别。`);
  }
  return document;
}

function columnIndex(cellReference: string) {
  const letters = cellReference.match(/^[A-Z]+/i)?.[0]?.toUpperCase() ?? "";
  let index = 0;
  for (const letter of letters) {
    index = index * 26 + letter.charCodeAt(0) - 64;
  }
  return Math.max(0, index - 1);
}

function columnReference(index: number) {
  let value = index + 1;
  let result = "";
  while (value > 0) {
    const remainder = (value - 1) % 26;
    result = String.fromCharCode(65 + remainder) + result;
    value = Math.floor((value - 1) / 26);
  }
  return result;
}

function readRichText(element: Element | null) {
  if (!element) return "";
  return Array.from(element.getElementsByTagName("t"))
    .map((node) => node.textContent ?? "")
    .join("");
}

function extractCellValue(cell: Element, sharedStrings: string[]) {
  const type = cell.getAttribute("t");
  if (type === "inlineStr") return readRichText(cell.getElementsByTagName("is")[0] ?? null);

  const rawValue = cell.getElementsByTagName("v")[0]?.textContent ?? "";
  if (type === "s") {
    const sharedIndex = Number(rawValue);
    return Number.isInteger(sharedIndex) ? sharedStrings[sharedIndex] ?? "" : "";
  }
  if (type === "b") return rawValue === "1" ? "TRUE" : "FALSE";
  return rawValue;
}

function getWorkbookSheetPath(archive: Record<string, Uint8Array>) {
  const workbook = archive["xl/workbook.xml"];
  const relationships = archive["xl/_rels/workbook.xml.rels"];
  if (!workbook || !relationships) {
    throw new Error("未找到 Excel 工作表。请上传 .xlsx 文件。");
  }

  const workbookDocument = parseXml(workbook, "Excel 工作簿");
  const firstSheet = workbookDocument.getElementsByTagName("sheet")[0];
  const relationshipId = firstSheet?.getAttribute("r:id");
  if (!relationshipId) {
    throw new Error("Excel 文件中没有可读取的工作表。");
  }

  const relationshipDocument = parseXml(relationships, "Excel 工作表关系");
  const relationship = Array.from(relationshipDocument.getElementsByTagName("Relationship")).find(
    (item) => item.getAttribute("Id") === relationshipId,
  );
  const target = relationship?.getAttribute("Target");
  if (!target) {
    throw new Error("Excel 工作表路径缺失。");
  }

  return target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
}

export function readXlsxRows(buffer: ArrayBuffer): SpreadsheetRow[] {
  const archive = unzipSync(new Uint8Array(buffer));
  const sheetPath = getWorkbookSheetPath(archive);
  const sheet = archive[sheetPath];
  if (!sheet) {
    throw new Error("未找到第一个 Excel 工作表。");
  }

  const sharedStrings = archive["xl/sharedStrings.xml"]
    ? Array.from(parseXml(archive["xl/sharedStrings.xml"], "Excel 共享文本").getElementsByTagName("si")).map((item) =>
        readRichText(item),
      )
    : [];
  const sheetDocument = parseXml(sheet, "Excel 工作表");
  const rows = Array.from(sheetDocument.getElementsByTagName("row"));
  if (!rows.length) return [];

  const readRow = (row: Element) => {
    const values = new Map<number, string>();
    for (const cell of Array.from(row.getElementsByTagName("c"))) {
      const reference = cell.getAttribute("r") ?? "";
      values.set(columnIndex(reference), extractCellValue(cell, sharedStrings));
    }
    return values;
  };

  const headers = readRow(rows[0]);
  const headerColumns = [...headers.entries()]
    .map(([index, value]) => [index, value.trim()] as const)
    .filter(([, value]) => Boolean(value));
  if (!headerColumns.length) {
    throw new Error("Excel 第一行需要包含字段标题，例如“账号用户名”。");
  }

  return rows.slice(1).map((row) => {
    const values = readRow(row);
    return Object.fromEntries(headerColumns.map(([index, header]) => [header, values.get(index) ?? ""]));
  });
}

function cellXml(reference: string, value: unknown) {
  const text = value === null || value === undefined ? "" : String(value);
  return `<c r="${reference}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
}

function buildSheetXml(rows: ReadonlyArray<ReadonlyArray<unknown>>, columnWidths: number[]) {
  const columns = columnWidths
    .map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`)
    .join("");
  const sheetRows = rows
    .map((row, rowIndex) => {
      const cells = row
        .map((value, columnIndexValue) => cellXml(`${columnReference(columnIndexValue)}${rowIndex + 1}`, value))
        .join("");
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    })
    .join("");

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <cols>${columns}</cols>
  <sheetData>${sheetRows}</sheetData>
</worksheet>`;
}

export function createXlsxFile(rows: ReadonlyArray<ReadonlyArray<unknown>>, columnWidths: number[]) {
  const now = new Date().toISOString();
  const files: Record<string, Uint8Array> = {
    "[Content_Types].xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
  <Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`),
    "_rels/.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`),
    "xl/workbook.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="账号主档" sheetId="1" r:id="rId1"/></sheets>
</workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    "xl/worksheets/sheet1.xml": strToU8(buildSheetXml(rows, columnWidths)),
    "xl/styles.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Aptos"/></font></fonts>
  <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf/></cellStyleXfs>
  <cellXfs count="1"><xf xfId="0"/></cellXfs>
</styleSheet>`),
    "docProps/core.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:creator>养号 BI</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>
</cp:coreProperties>`),
    "docProps/app.xml": strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>养号 BI</Application></Properties>`),
  };
  return new Blob([zipSync(files, { level: 6 })], { type: XLSX_MIME_TYPE });
}

export function downloadXlsx(filename: string, rows: ReadonlyArray<ReadonlyArray<unknown>>, columnWidths: number[]) {
  const url = URL.createObjectURL(createXlsxFile(rows, columnWidths));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
