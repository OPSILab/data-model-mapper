/* Excel sources (.xlsx and .xls), treated as CSV: the first row of the sheet gives the names of the columns, every other
 * row is mapped as a CSV row. The sheet is chosen in the map with the key "_sheet_name_from_excel" (not a field of the
 * output); without it, the first sheet. The file can come as base64 in the body (also as a data: URL), from an url, from
 * a source saved in the database (POST /source with the base64), from a file of the source folder.
 * (src/utils/decoders/excel.js, src/parsers/excelParser.js)
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const http_ = require("http")
const axios = require("axios")
const XLSX = require("xlsx")
const { connectTestDb, startDmm } = require("./helpers/harness")

const http = axios.create({ validateStatus: () => true, timeout: 30000 })

const dataModel = {
    type: "object",
    properties: {
        name: { type: "string" },
        size: { type: "number" },
        active: { type: "boolean" },
        opened: { type: "string" },
        street: { type: "string" },
        number: { type: "string" },
        city: { type: "string" },
        people: { type: "integer" }
    }
}

// sheet 1 "Negozi": types of the cells, a column with a dot in its name, an empty cell, an empty row
const shops = [
    ["name", "size", "active", "opened", "n. civico", "via"],
    ["Bottega", 12.5, true, new Date(Date.UTC(2024, 0, 31)), "3/a", "Roma"],
    ["Emporio", 40, false, new Date(Date.UTC(2023, 5, 1)), "", "Milano"],
    [],
    ["Chiosco", 2, true, null, "7", "Garibaldi"]
]
// sheet 2 "Foglio 2": other columns
const towns = [
    ["città", "abitanti"],
    ["Torino", 848000],
    ["Bari", 316000]
]

// the dates as Excel keeps them: a serial number (days since 1900, no time zone) with a date format
function shopsSheet() {
    const serial = date => date && (date.getTime() / 86400000 + 25569)
    const sheet = XLSX.utils.aoa_to_sheet(shops.map((row, i) => i ? row.map((value, j) => j == 3 ? serial(value) : value) : row))
    for (const row of [2, 3]) {
        const cell = sheet["!data"] ? sheet["!data"][row - 1][3] : sheet["D" + row]
        cell.z = "dd/mm/yyyy"
    }
    return sheet
}

function workbook(bookType) {
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(book, shopsSheet(), "Negozi")
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(towns), "Foglio 2")
    return XLSX.write(book, { type: "buffer", bookType })
}
const xlsx = workbook("xlsx")
const xls = workbook("biff8")

const shopsMap = { name: "name", size: "size", active: "active", opened: "opened", number: "n. civico", street: "via", targetDataModel: "DataModelTemp" }
const townsMap = { city: "città", people: "abitanti", _sheet_name_from_excel: "Foglio 2", targetDataModel: "DataModelTemp" }
const config = { NGSI_entity: false, mappingReport: true, writers: [] }

const expectedShops = [
    { name: "Bottega", size: 12.5, active: true, opened: "2024-01-31T00:00:00.000Z", number: "3/a", street: "Roma" },
    { name: "Emporio", size: 40, active: false, opened: "2023-06-01T00:00:00.000Z", street: "Milano" },
    { name: "Chiosco", size: 2, active: true, number: "7", street: "Garibaldi" }
]
const expectedTowns = [{ city: "Torino", people: 848000 }, { city: "Bari", people: 316000 }]

// the rows without the mapping report and the fields added by the mapper
const rows = data => (Array.isArray(data) ? data : []).filter(row => row && !row.MAPPING_REPORT && (row.name !== undefined || row.city !== undefined))
    .map(row => Object.fromEntries(Object.entries(row).filter(([key]) => key in dataModel.properties)))

describe("Excel sources", function () {
    let dmm, server, fileUrl

    before(async function () {
        dmm = await startDmm(await connectTestDb())
        server = http_.createServer((req, res) => {
            const body = req.url.endsWith(".xls") ? xls : xlsx
            res.writeHead(200, { "content-type": "application/octet-stream" })
            res.end(body)
        })
        await new Promise(resolve => server.listen(0, "127.0.0.1", resolve))
        fileUrl = name => `http://127.0.0.1:${server.address().port}/${name}`
    })
    after(async function () {
        if (dmm) await dmm.stop()
        if (server) { server.closeAllConnections(); server.close() }
    })

    const transform = body => http.post(dmm.api + "/map/transform", { sourceDataType: "xlsx", mapData: shopsMap, dataModel, config, ...body })

    it("xlsx in base64: the first sheet; numbers, booleans, dates (ISO), a column with a dot in its name", async function () {
        const res = await transform({ sourceData: xlsx.toString("base64") })
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.deepStrictEqual(rows(res.data), expectedShops)
    })

    it("the sheet named by _sheet_name_from_excel (also ignoring case); the key is not in the output", async function () {
        for (const sheet of ["Foglio 2", "foglio 2 "]) {
            const res = await transform({ sourceData: xlsx.toString("base64"), mapData: { ...townsMap, _sheet_name_from_excel: sheet } })
            assert.strictEqual(res.status, 200, JSON.stringify(res.data))
            assert.deepStrictEqual(rows(res.data), expectedTowns)
            for (const row of res.data)
                assert.ok(!("_sheet_name_from_excel" in row), JSON.stringify(row))
        }
    })

    it("xls (the old binary format), also as a data: URL", async function () {
        for (const sourceData of [xls.toString("base64"), "data:application/vnd.ms-excel;base64," + xls.toString("base64")]) {
            const res = await transform({ sourceDataType: "xls", sourceData })
            assert.strictEqual(res.status, 200, JSON.stringify(res.data))
            assert.deepStrictEqual(rows(res.data), expectedShops)
        }
    })

    it("from an url (xlsx and xls)", async function () {
        let res = await transform({ sourceDataURL: fileUrl("negozi.xlsx"), mapData: townsMap })
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.deepStrictEqual(rows(res.data), expectedTowns)
        res = await transform({ sourceDataType: "xls", sourceDataURL: fileUrl("negozi.xls") })
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.deepStrictEqual(rows(res.data), expectedShops)
    })

    it("a file of the source folder (sourceDataIn), with its extension as type", async function () {
        const fs = require("fs"), path = require("path")
        fs.mkdirSync(path.join(dmm.workDir, "input"), { recursive: true })
        fs.writeFileSync(path.join(dmm.workDir, "input", "negozi.xlsx"), xlsx)
        const res = await transform({ sourceDataIn: "negozi.xlsx", sourceDataType: undefined, mapData: townsMap })
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.deepStrictEqual(rows(res.data), expectedTowns)
    })

    it("a source saved in the database and a mapper record with the sheet in its map", async function () {
        const record = await http.post(dmm.api + "/map/register", {
            name: "excel-towns", map: townsMap, dataModel, sourceDataType: "xlsx", sourceData: [], config
        })
        assert.strictEqual(record.status, 200, JSON.stringify(record.data))
        const source = await http.post(dmm.api + "/source", { name: "excel-towns", source: xlsx.toString("base64"), mapRef: record.data._id })
        assert.strictEqual(source.status, 200, JSON.stringify(source.data))
        for (let i = 0; i < 2; i++) { // twice: the sheet stays in the saved map
            const res = await http.post(dmm.api + "/map/transform", { mapID: record.data._id, config })
            assert.strictEqual(res.status, 200, JSON.stringify(res.data))
            assert.deepStrictEqual(rows(res.data), expectedTowns)
        }
        const saved = await http.get(dmm.api + "/map?id=" + record.data._id)
        assert.strictEqual(saved.data.map._sheet_name_from_excel, "Foglio 2")
    })

    it("no schema mode: the sheet is not a field of the schema", async function () {
        const res = await transform({ sourceData: xlsx.toString("base64"), mapData: townsMap, dataModel: undefined, config: { ...config, noSchema: true } })
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        const mapped = res.data.filter(row => row && !row.MAPPING_REPORT)
        assert.deepStrictEqual(mapped.map(row => row.city), ["Torino", "Bari"])
        for (const row of mapped)
            assert.ok(!("_sheet_name_from_excel" in row), JSON.stringify(row))
    })

    it("a sheet that does not exist: 400 with the sheets of the file", async function () {
        const res = await transform({ sourceData: xlsx.toString("base64"), mapData: { ...townsMap, _sheet_name_from_excel: "Foglio 3" } })
        assert.strictEqual(res.status, 400, JSON.stringify(res.data))
        const message = JSON.stringify(res.data)
        assert.match(message, /Foglio 3/)
        assert.match(message, /Negozi/)
        assert.match(message, /Foglio 2/)
    })

    it("not an Excel file: 400", async function () {
        const res = await transform({ sourceData: Buffer.from("name;size\nx;1").toString("base64") })
        assert.strictEqual(res.status, 400, JSON.stringify(res.data))
        const text = await transform({ sourceData: "name;size\nx;1" })
        assert.strictEqual(text.status, 400, JSON.stringify(text.data))
    })

    it("POST /excel/preview (for the GUI): sheets, columns, first rows; by base64, url, saved source; errors", async function () {
        const preview = body => http.post(dmm.api + "/excel/preview", body)
        let res = await preview({ sourceData: xlsx.toString("base64"), rows: 2 })
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.deepStrictEqual(res.data.sheets, ["Negozi", "Foglio 2"])
        assert.strictEqual(res.data.sheet, "Negozi")
        assert.deepStrictEqual(res.data.columns, ["name", "size", "active", "opened", "n. civico", "via"])
        assert.strictEqual(res.data.total, 3)
        assert.deepStrictEqual(res.data.rows.map(row => row.name), ["Bottega", "Emporio"])
        res = await preview({ sourceDataURL: fileUrl("negozi.xls"), sheet: "foglio 2" })
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.strictEqual(res.data.sheet, "Foglio 2")
        assert.deepStrictEqual(res.data.rows, [{ "città": "Torino", abitanti: 848000 }, { "città": "Bari", abitanti: 316000 }])
        const source = (await http.get(dmm.api + "/source?name=excel-towns")).data
        res = await preview({ sourceDataID: source._id, sheet: "Foglio 2" })
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.deepStrictEqual(res.data.columns, ["città", "abitanti"])
        assert.strictEqual((await preview({ sourceData: xlsx.toString("base64"), sheet: "Foglio 9" })).status, 400)
        assert.strictEqual((await preview({ sourceData: Buffer.from("a;b").toString("base64") })).status, 400)
        assert.strictEqual((await preview({})).status, 400)
        assert.strictEqual((await preview({ sourceDataID: "0".repeat(24) })).status, 404)
    })

    it("the mapper still answers after the errors", async function () {
        const res = await transform({ sourceData: xlsx.toString("base64") })
        assert.strictEqual(res.status, 200, JSON.stringify(res.data))
        assert.deepStrictEqual(rows(res.data), expectedShops)
    })
})
