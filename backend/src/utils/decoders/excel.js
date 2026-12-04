/* Excel sources (.xlsx and the old binary .xls) as rows: the first row of the sheet gives the names of the columns,
 * every other row becomes an object { column: value }, as a CSV row, mapped the same way.
 *  - the sheet: the map key "_sheet_name_from_excel" (removed from the map before mapping), the first sheet without
 *    it; a sheet that does not exist is an error listing the sheets of the file;
 *  - the values keep the type of the cell: numbers, booleans, text; dates in ISO 8601 (UTC, as Excel has no time zone);
 *    formulas give the value computed when the file was saved; empty cells are fields not there (as an empty CSV cell); empty rows skipped.
 * The file comes as a Buffer (url, minio, file path) or base64 (the body of the requests, also as a data: URL).
 */
const XLSX = require("xlsx")

const SHEET_KEY = "_sheet_name_from_excel"
const EXCEL_TYPES = ["xlsx", "xls", "excel"]

/** "xlsx", ".xls", "Excel"...: an Excel source type. */
function isExcelType(type) {
    return EXCEL_TYPES.includes(String(type || "").toLowerCase().replace(/^\./, ""))
}

/** An error of the request (wrong sheet, not an Excel file): answered with this status. */
function requestError(message) {
    const error = new Error(message)
    error.status = 400
    return error
}

// what a base64 Excel file starts with: zip (.xlsx) "UEsDB", OLE2 (.xls) "0M8R4KGx"
const EXCEL_BASE64 = /^(data:[^,]*;base64,)?(UEsDB|0M8R4KGx)/

/** A text that is an Excel file in base64 (a source saved with its content in base64). */
function isExcelBase64(text) {
    return typeof text == "string" && EXCEL_BASE64.test(text.slice(0, 80))
}

/** The bytes of the file: Buffer, ArrayBuffer / typed array, a serialized Buffer, base64 or a data: URL. */
function toBuffer(data) {
    if (Array.isArray(data) && data.length == 1)
        data = data[0]
    if (Buffer.isBuffer(data))
        return data
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data))
        return Buffer.from(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data)
    if (data && data.type == "Buffer" && Array.isArray(data.data))
        return Buffer.from(data.data)
    if (typeof data == "string") {
        const base64 = data.replace(/^data:[^,]*;base64,/, "").replace(/\s+/g, "")
        if (base64 && /^[A-Za-z0-9+/]+={0,2}$/.test(base64))
            return Buffer.from(base64, "base64")
    }
    throw requestError("The Excel source must be the file itself: a file, an url or its content in base64")
}

// what an Excel file starts with: .xlsx / .xlsb (zip), .xls (OLE2 compound file), .xls saved as XML Spreadsheet 2003.
// SheetJS also reads CSV, HTML, plain text...: a CSV sent as an Excel source would be read as one, with its guesses.
function isExcelBytes(buffer) {
    if (buffer.length >= 4 && buffer[0] == 0x50 && buffer[1] == 0x4B && buffer[2] == 0x03 && buffer[3] == 0x04)
        return true
    if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])))
        return true
    const head = buffer.subarray(0, 2048).toString("utf8")
    return /^\uFEFF?\s*<\?xml/.test(head) && head.includes("urn:schemas-microsoft-com:office:spreadsheet")
}

function readWorkbook(data) {
    const buffer = toBuffer(data)
    if (!isExcelBytes(buffer))
        throw requestError("The source is not an Excel file (.xlsx, .xls): for a CSV use the CSV source type")
    let workbook
    try {
        // the dates as their serial numbers with the format of the cell (cellNF), converted by excelDates: the dates
        // of SheetJS (cellDates) depend on the time zone of the server and on the version of the library
        workbook = XLSX.read(buffer, { type: "buffer", cellDates: false, cellNF: true })
    }
    catch (error) {
        throw requestError("The source is not a readable Excel file (.xlsx, .xls): " + error.message)
    }
    if (!workbook.SheetNames?.length)
        throw requestError("The Excel file has no sheets")
    excelDates(workbook)
    return workbook
}

/* A date in Excel is a number of days (since 1900, or 1904 for the files with that option) shown with a date format,
 * without time zone: 45322 is 31/01/2024 wherever the file is opened. As ISO 8601 in UTC: 2024-01-31T00:00:00.000Z. */
// a text cell: without its date format (SheetJS 0.20 would read the text as a date again, in the local time zone)
function asText(cell, text) {
    cell.t = "s"
    cell.v = cell.w = text
    delete cell.z
}

function excelDates(workbook) {
    const date1904 = !!workbook.Workbook?.WBProps?.date1904
    for (const name of workbook.SheetNames) {
        const sheet = workbook.Sheets[name]
        for (const address in sheet) {
            const cell = sheet[address]
            if (address[0] == "!" || !cell)
                continue
            if (cell.t == "n" && cell.z && XLSX.SSF.is_date(cell.z)) {
                const date = XLSX.SSF.parse_date_code(cell.v, { date1904 })
                if (date) {
                    asText(cell, new Date(Date.UTC(date.y, date.m - 1, date.d, date.H, date.M, Math.floor(date.S))).toISOString())
                }
            }
            else if (cell.t == "d" && cell.v instanceof Date)
                asText(cell, cell.v.toISOString())
        }
    }
}

/** The names of the sheets, in the order of the file. */
function sheetNames(data) {
    return readWorkbook(data).SheetNames
}

/** The name of the sheet asked (exact, else ignoring case and spaces at the ends), the first one when none. */
function chooseSheet(workbook, sheet) {
    const names = workbook.SheetNames
    if (sheet === undefined || sheet === null || String(sheet).trim() === "")
        return names[0]
    const asked = String(sheet)
    const found = names.find(name => name === asked)
        || names.find(name => name.trim().toLowerCase() === asked.trim().toLowerCase())
    if (!found)
        throw requestError(`Sheet "${asked}" not found in the Excel file. Its sheets: ${names.map(name => `"${name}"`).join(", ")}`)
    return found
}

function cellValue(value) {
    if (value instanceof Date)
        return isNaN(value.getTime()) ? undefined : value.toISOString()
    return value
}

/** The rows of a sheet: { column: value }, the columns from its first row. */
function sheetRows(data, sheet) {
    const workbook = data && data.SheetNames ? data : readWorkbook(data)
    const name = chooseSheet(workbook, sheet)
    const rows = XLSX.utils.sheet_to_json(workbook.Sheets[name], { raw: true, blankrows: false })
    return rows.map(row => {
        const clean = {}
        for (const [key, value] of Object.entries(row)) {
            const v = cellValue(value)
            if (v !== undefined && v !== null && v !== "")
                clean[key] = v
        }
        return clean
    })
}

/** For the GUI: the sheets of the file, the columns (first row, in order) and the first rows of one of them. */
function preview(data, sheet, limit = 20) {
    const workbook = readWorkbook(data)
    const name = chooseSheet(workbook, sheet)
    const header = XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, raw: true, blankrows: false })[0] || []
    const columns = header.map(cellValue).filter(value => value !== undefined && value !== null && value !== "").map(String)
    const rows = sheetRows(workbook, name)
    return { sheets: workbook.SheetNames, sheet: name, columns, rows: rows.slice(0, Math.max(0, limit)), total: rows.length }
}

/** The sheet named by the map (its key "_sheet_name_from_excel", removed from the map), undefined when none. */
function takeSheetFromMap(map) {
    if (!map || typeof map != "object")
        return undefined
    const sheet = map[SHEET_KEY]
    delete map[SHEET_KEY]
    return sheet
}

module.exports = { SHEET_KEY, isExcelType, isExcelBase64, toBuffer, readWorkbook, sheetNames, sheetRows, preview, takeSheetFromMap, requestError }
