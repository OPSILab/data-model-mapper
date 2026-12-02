/* Every Eurostat SDMX dataset Orion points to, through the mapper, as the Source-Connector asks for it (streamed,
 * parts of 500): a mock of the Eurostat API serves tests/fixtures/eurostat/orion, i.e. each dataset cut to its first
 * observations (1000), its structure and its codelists, at the real paths: the Eurostat base url of the Orion
 * distributions is replaced by the one of the mock. Rebuild / extend the fixtures with
 *   node tests/fixtures/eurostat/fetch-orion-datasets.js --distributions <Orion entities.json>
 * The expected observations are read from the fixture files (helpers/sdmx.js), not from the mapper.
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const fs = require("fs")
const path = require("path")
const zlib = require("zlib")
const { connectTestDb, startDmm, startEurostat, orionManifest, ORION_FIXTURES } = require("./helpers/harness")
const c = require("./helpers/client")
const { observations, keyOf, dimensionCodelists } = require("./helpers/sdmx")
const maps = require("../../assets/maps.js")

// The metadata distributions in Orion (format XML like the data, but the dataflow of the dataset): the Source-Connector
// sends them to the mapper too, and they must end with an error and no datapoints. Hardcoded, as they are in Orion.
const METADATA_DISTRIBUTIONS = [
    "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/dataflow/ESTAT/bd_hgnace_r?references=descendants&detail=referencepartial&format=sdmx_2.1_generic&compressed=true",
    "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/dataflow/ESTAT/bd_salge1_nace_r?references=descendants&detail=referencepartial&format=sdmx_2.1_generic&compressed=true",
    "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/dataflow/ESTAT/bd_salge1_size_r?references=descendants&detail=referencepartial&format=sdmx_2.1_generic&compressed=true",
    "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/dataflow/ESTAT/edat_lfse_22?references=descendants&detail=referencepartial&format=sdmx_2.1_generic&compressed=true",
    "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/dataflow/ESTAT/educ_uoe_enra14?references=descendants&detail=referencepartial&format=sdmx_2.1_generic&compressed=true",
    "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/dataflow/ESTAT/educ_uoe_enrt06?references=descendants&detail=referencepartial&format=sdmx_2.1_generic&compressed=true",
    "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/dataflow/ESTAT/tran_r_elvehst?references=descendants&detail=referencepartial&format=sdmx_2.1_generic&compressed=true"
]

const manifest = orionManifest()
const datasets = Object.entries(manifest.datasets).sort(([a], [b]) => a.localeCompare(b))
const sorted = list => [...list].sort()
const codelist = name => {
    const file = path.join(ORION_FIXTURES, "codelist", name + ".tsv")
    return fs.existsSync(file) ? Object.fromEntries(fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => line.split("\t"))) : {}
}
// dimension -> { code: label }, through the DimensionList of the structure of the dataset
const labelsOf = code => {
    const structure = zlib.gunzipSync(fs.readFileSync(path.join(ORION_FIXTURES, "dataflow", code + ".xml.gz"))).toString("utf8")
    return Object.fromEntries(Object.entries(dimensionCodelists(structure)).map(([dim, name]) => [dim, codelist(name)]))
}

const describeIfAny = datasets.length ? describe : describe.skip
describeIfAny(`the Eurostat SDMX datasets of Orion (${datasets.length}, first ${manifest.limit} observations each)`, function () {
    let dmm, eurostat

    before(async function () {
        eurostat = await startEurostat({ fixtures: "orion" })
        dmm = await startDmm(await connectTestDb(), { batch: 500 })
    })
    after(async function () {
        if (dmm) await dmm.stop()
        if (eurostat) await eurostat.stop()
    })

    for (const [code, entry] of datasets) {
        const xml = zlib.gunzipSync(fs.readFileSync(path.join(ORION_FIXTURES, "data", code + ".xml.gz"))).toString("utf8")
        const expected = observations(xml)
        const parts = Math.ceil(expected.length / 500)

        it(`${code}: parse (no map), ${entry.observations} observations in ${parts} parts, codes and values as in the dataset`, async function () {
            assert.ok(entry.observations > 0, "fixture without observations: run fetch-orion-datasets.js --only " + code)
            assert.strictEqual(expected.length, entry.observations, "fixture vs manifest")
            const session = await c.readSession(dmm.api, await c.startSession(dmm.api, eurostat.local(entry.downloadURL), { map: false }))
            assert.strictEqual(session.state.status, "done", JSON.stringify(session.state))
            assert.strictEqual(session.parts.length, parts)
            assert.strictEqual(session.state.MAPPING_REPORT.Processed_objects, expected.length)
            assert.deepStrictEqual(sorted(session.rows.map(row => keyOf({ obs: row.obs, value: row.value }))), sorted(expected.map(keyOf)))
            const labels = labelsOf(code)
            assert.ok(Object.keys(labels).length, "dimensions with a codelist")
            for (const row of session.rows) {
                assert.strictEqual(row.survey, entry.survey)
                assert.ok(row.source && row.timestamp && row.region, "source, timestamp, region")
                // every dimension with a codelist: its label (the code itself when the codelist does not have it)
                for (const [dim, byCode] of Object.entries(labels))
                    assert.strictEqual(row.obsHR[dim], byCode[row.obs[dim]] ?? row.obs[dim], `${dim}=${row.obs[dim]}`)
            }
        })

        if (maps[entry.survey])
            it(`${code}: light map of assets/maps.js (${entry.survey}): one datapoint per observation, every dimension filled`, async function () {
                assert.ok(entry.observations > 0, "fixture without observations: run fetch-orion-datasets.js --only " + code)
                const url = eurostat.local(entry.downloadURL)
                await c.registerMap(dmm.api, entry.survey, url)
                const session = await c.readSession(dmm.api, await c.startSession(dmm.api, url, { map: true }))
                assert.strictEqual(session.state.status, "done", JSON.stringify(session.state))
                assert.strictEqual(session.rows.length, expected.length)
                const width = c.dimensionPaths(entry.survey).length
                for (const row of session.rows) {
                    assert.strictEqual(row.survey, entry.survey)
                    assert.strictEqual(row.dimensions.length, width)
                    // a key of maps.js that the dataset does not have would leave a hole here
                    assert.ok(row.dimensions.every(d => d !== undefined && d !== null && d !== ""),
                        `${entry.survey}: dimensions ${JSON.stringify(row.dimensions)} for obs ${JSON.stringify(row.obs)}`)
                }
            })
        else
            it(`${code}: light map of assets/maps.js`, { skip: `no light map for ${entry.survey}: the Source-Connector parses it` })
    }

    for (const metadataURL of METADATA_DISTRIBUTIONS) {
        const code = metadataURL.match(/\/dataflow\/ESTAT\/([^?]+)/)[1]
        it(`metadata distribution of ${code}: the session ends with an error, no datapoints`, async function (t) {
            // the file must really be served: otherwise the error would be the 404 of the mock, not the metadata
            if (!fs.existsSync(path.join(ORION_FIXTURES, "dataflow", code + ".xml.gz")))
                return t.skip("not in the fixtures yet") // (fetch-orion-datasets.js)
            const url = eurostat.local(metadataURL)
            const asked = eurostat.requests.length
            const session = await c.readSession(dmm.api, await c.startSession(dmm.api, url, { map: false }), { timeoutMs: 20000 })
            assert.ok(eurostat.requests.slice(asked).includes(url.slice(url.indexOf("/eurostat/"))), "the mapper downloaded the metadata")
            assert.strictEqual(session.state.status, "error", JSON.stringify(session.state))
            assert.doesNotMatch(String(session.state.error), /\b404\b/, "failed on the content, not on the download")
            assert.deepStrictEqual(session.rows, [])
        })
    }
})
