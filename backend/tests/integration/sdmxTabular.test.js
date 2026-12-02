/* SDMX-CSV and TSV of Eurostat (decodeFrom / sourceDataType "sdmx-csv", "sdmx-tsv"): the real mapper, the mock of
 * Eurostat with the fixtures of bd_hgnace_r in the three formats of the same extraction
 * (orion/data, orion/tsv, orion/csv: build-tabular-fixtures.js). The rows must be those of sdmx-xml.
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const fs = require("fs")
const path = require("path")
const { connectTestDb, startDmm, startEurostat, orionManifest, ORION_FIXTURES } = require("./helpers/harness")
const c = require("./helpers/client")

const CODE = "bd_hgnace_r", SURVEY = "BD_HGNACE_R"
const available = ["data/" + CODE + ".xml.gz", "tsv/" + CODE + ".tsv.gz", "csv/" + CODE + ".csv.gz"]
    .every(file => fs.existsSync(path.join(ORION_FIXTURES, file)))

// a row without what depends on the time of the extraction; dimensions compared as a set: the XML has Eurostat's own
// order of the dimensions, the tables the order of the DSD (in map mode the light map reorders them anyway)
const sortedObject = o => o && Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]]))
const comparable = (row, { dimensionsAsSet = true } = {}) => JSON.stringify({
    ...row, timestamp: undefined, dateCreated: undefined, dateModified: undefined,
    obs: sortedObject(row.obs), obsHR: sortedObject(row.obsHR),
    dimensions: dimensionsAsSet ? [...(row.dimensions || [])].sort() : row.dimensions,
    rawDimensions: [...(row.rawDimensions || [])].sort()
})
const rowsOf = (session, options) => session.rows.map(row => comparable(row, options)).sort()

describe("SDMX-CSV and TSV of Eurostat (sdmx-csv, sdmx-tsv)", { skip: !available && "fixtures of " + CODE + " missing" }, function () {
    let dmm, eurostat, urls
    const parsed = {}

    before(async function () {
        eurostat = await startEurostat({ fixtures: "orion" })
        dmm = await startDmm(await connectTestDb(), { batch: 300 })
        const data = `${eurostat.base}/data/${CODE}`
        urls = {
            "sdmx-xml": eurostat.local(orionManifest().datasets[CODE].downloadURL),
            "sdmx-tsv": data + "?format=TSV&compressed=true",
            "sdmx-csv": data + "?format=SDMX-CSV&compressed=true"
        }
    })
    after(async function () {
        if (dmm) await dmm.stop()
        if (eurostat) await eurostat.stop()
    })

    it("parse: the same rows as sdmx-xml (labels of the codelists, region, survey), in parts", async function () {
        for (const [format, url] of Object.entries(urls)) {
            parsed[format] = await c.readSession(dmm.api, await c.startSession(dmm.api, url, { map: false, format }))
            assert.strictEqual(parsed[format].state.status, "done", format + ": " + JSON.stringify(parsed[format].state))
            assert.strictEqual(parsed[format].rows.length, 1000, format)
            assert.strictEqual(parsed[format].parts.length, 4, format + ": 1000 rows in parts of 300")
            assert.strictEqual(parsed[format].state.MAPPING_REPORT.Processed_objects, 1000, format)
        }
        const xml = rowsOf(parsed["sdmx-xml"])
        assert.deepStrictEqual(rowsOf(parsed["sdmx-tsv"]), xml)
        assert.deepStrictEqual(rowsOf(parsed["sdmx-csv"]), xml)
        for (const row of parsed["sdmx-csv"].rows) {
            assert.strictEqual(row.survey, SURVEY)
            assert.strictEqual(row.source, "ESTAT")
            assert.ok(!Number.isNaN(Date.parse(row.timestamp)), "timestamp: the time of the decoding")
        }
        // the confidential observations: no value, CONF_STATUS C, as <Obs CONF_STATUS="C"/>
        const confidential = parsed["sdmx-tsv"].rows.filter(row => row.obs.conf_status === "C")
        assert.ok(confidential.length > 0)
        assert.ok(confidential.every(row => row.value === undefined))
        // parse mode: the dimensions in the order of the table (DSD), the TSV and the SDMX-CSV the same
        assert.deepStrictEqual(rowsOf(parsed["sdmx-tsv"], { dimensionsAsSet: false }), rowsOf(parsed["sdmx-csv"], { dimensionsAsSet: false }))
    })

    it("light map of assets/maps.js: the same datapoints as sdmx-xml, dimensions in the same order", async function () {
        const mapped = {}
        for (const [format, url] of Object.entries(urls)) {
            await c.registerMap(dmm.api, SURVEY, url) // maps are found by the url (mapDescription)
            mapped[format] = await c.readSession(dmm.api, await c.startSession(dmm.api, url, { map: true, format }))
            assert.strictEqual(mapped[format].state.status, "done", format + ": " + JSON.stringify(mapped[format].state))
            assert.strictEqual(mapped[format].rows.length, 1000, format)
        }
        const xml = rowsOf(mapped["sdmx-xml"], { dimensionsAsSet: false })
        assert.deepStrictEqual(rowsOf(mapped["sdmx-tsv"], { dimensionsAsSet: false }), xml)
        assert.deepStrictEqual(rowsOf(mapped["sdmx-csv"], { dimensionsAsSet: false }), xml)
    })

    it("TSV not compressed (text as it is): the same rows", async function () {
        const session = await c.readSession(dmm.api, await c.startSession(dmm.api, urls["sdmx-tsv"].replace("&compressed=true", ""), { map: false, format: "sdmx-tsv" }))
        assert.strictEqual(session.state.status, "done", JSON.stringify(session.state))
        assert.deepStrictEqual(rowsOf(session), rowsOf(parsed["sdmx-xml"]))
    })

    it("the format declared is not that of the data (an SDMX-ML as sdmx-csv, a TSV as sdmx-csv), parse and map: an error, no rows", async function () {
        // map: true on the url of the TSV, whose map the light map test registered
        for (const [url, format, error, map] of [[urls["sdmx-xml"], "sdmx-csv", /XML/, false], [urls["sdmx-tsv"], "sdmx-csv", /TSV, not CSV/, false], [urls["sdmx-tsv"], "sdmx-csv", /TSV, not CSV/, true]]) {
            const session = await c.readSession(dmm.api, await c.startSession(dmm.api, url, { map, format }), { timeoutMs: 20000 })
            assert.strictEqual(session.state.status, "error", JSON.stringify(session.state))
            assert.match(String(session.state.error), error)
            assert.deepStrictEqual(session.rows, [])
        }
    })

    it("a dataset Eurostat does not have in that format (404): an error", async function () {
        const url = `${eurostat.base}/data/nama_10r_3gdp?format=TSV&compressed=true`
        const session = await c.readSession(dmm.api, await c.startSession(dmm.api, url, { map: false, format: "sdmx-tsv" }), { timeoutMs: 20000 })
        assert.strictEqual(session.state.status, "error", JSON.stringify(session.state))
        assert.deepStrictEqual(session.rows, [])
    })
})
