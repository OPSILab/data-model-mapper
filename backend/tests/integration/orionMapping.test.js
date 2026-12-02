/* Mapping of the Eurostat datasets that Orion points to (DistributionDCAT-AP entities put there by Idra and
 * synchronized by the Source-Connector): SDMX 2.1 StructureSpecific, gzip (?format=sdmx_2.1_structured&compressed=true),
 * labels from the dataflow structure and the codelists of the Eurostat API. Fixture: a slice of NAMA_10R_3GDP
 * (tests/fixtures/eurostat, rebuilt by build-fixtures.js), served by a local "Eurostat".
 * The expected values are read from the fixture files themselves, not from the mapper.
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const fs = require("fs")
const path = require("path")
const zlib = require("zlib")
const { connectTestDb, startDmm, startEurostat, FIXTURES } = require("./helpers/harness")
const c = require("./helpers/client")

// ---- the oracle, from the fixture files ----
const xml = zlib.gunzipSync(fs.readFileSync(path.join(FIXTURES, "nama_10r_3gdp.structured.xml.gz"))).toString("utf8")
const attrs = text => Object.fromEntries([...text.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]]))
const EXPECTED = []
for (const [, seriesAttrs, body] of xml.matchAll(/<Series ([^>]*)>([\s\S]*?)<\/Series>/g)) {
    const series = attrs(seriesAttrs)
    for (const [, obsAttrs] of body.matchAll(/<Obs ([^>]*)\/>/g)) {
        const obs = attrs(obsAttrs)
        EXPECTED.push({ geo: series.geo, unit: series.unit, freq: series.freq, time_period: obs.TIME_PERIOD, value: Number(obs.OBS_VALUE), flag: obs.OBS_FLAG })
    }
}
const PREPARED = xml.match(/<m:Prepared>([^<]+)</)[1]
const codelist = file => Object.fromEntries(fs.readFileSync(path.join(FIXTURES, file), "utf8").trim().split("\n").map(line => line.split("\t")))
const LABELS = { geo: codelist("codelist_GEO_27.0.tsv"), unit: codelist("codelist_UNIT_70.0.tsv"), freq: codelist("codelist_FREQ_3.9.tsv") }
// NUTS level of the geo codes of the fixture (NUTS 2024); aggregates are not NUTS: the code itself
const REGION = { AL: "NUTS0", IT: "NUTS0", DE: "NUTS0", ITC: "NUTS1", DE1: "NUTS1", ITC1: "NUTS2", ITI4: "NUTS2", DE11: "NUTS2", ITC11: "NUTS3", ITI43: "NUTS3", DE111: "NUTS3", EU27_2020: "EU27_2020" }

const key = o => [o.geo, o.unit, o.freq, o.time_period, o.value].join("|")
const keyOfRow = row => key({ ...row.obs, value: row.value })
const sorted = list => [...list].sort()

describe("mapping of the Eurostat datasets of Orion (NAMA_10R_3GDP)", function () {
    let dmm, eurostat, url
    const light = {}, full = {}, parsed = {}

    before(async function () {
        eurostat = await startEurostat()
        dmm = await startDmm(await connectTestDb(), { batch: 500 })
        url = eurostat.orionUrl("nama_10r_3gdp")
        assert.strictEqual(EXPECTED.length, 2012, "fixture")
    })
    after(async function () {
        if (dmm) await dmm.stop()
        if (eurostat) await eurostat.stop()
    })

    it("map, light mode (the map registered by assets/register-light-maps.mjs): one datapoint per observation", async function () {
        await c.registerMap(dmm.api, "NAMA_10R_3GDP", url, "light")
        const before = eurostat.requests.length
        Object.assign(light, await c.readSession(dmm.api, await c.startSession(dmm.api, url, { map: true })))
        assert.strictEqual(light.state.status, "done")
        assert.deepStrictEqual(sorted(light.rows.map(keyOfRow)), sorted(EXPECTED.map(key)))
        // the dataset once, its structure once, one request per codelist of a dimension
        const asked = eurostat.requests.slice(before).map(request => request.split("?")[0].replace(/^.*\/2\.1/, ""))
        assert.deepStrictEqual(sorted(asked), sorted([
            "/data/nama_10r_3gdp", "/dataflow/ESTAT/nama_10r_3gdp/1.0",
            "/codelist/ESTAT/FREQ/3.9", "/codelist/ESTAT/UNIT/70.0", "/codelist/ESTAT/GEO/27.0"
        ]))
    })

    it("datapoint: survey, source, timestamp of the dataset; labels from the codelists; dimensions as in maps.js", function () {
        for (const row of light.rows) {
            assert.strictEqual(row.survey, "NAMA_10R_3GDP")
            assert.strictEqual(row.source, "ESTAT")
            assert.strictEqual(row.timestamp, PREPARED)
            assert.strictEqual(typeof row.value, "number")
            for (const dim of ["geo", "unit", "freq"])
                assert.strictEqual(row.obsHR[dim], LABELS[dim][row.obs[dim]], `${dim} ${row.obs[dim]}`)
            assert.strictEqual(row.obsHR.time_period, row.obs.time_period)
            assert.deepStrictEqual(row.dimensions, [row.obsHR.geo, row.obsHR.freq, row.obsHR.unit, row.obsHR.time_period])
            assert.ok(row.rawDimensions.includes("time_period"), "TIME_PERIOD has no codelist")
            assert.ok(!row.rawDimensions.includes("geo") && !row.rawDimensions.includes("unit"))
            assert.strictEqual(row.reordered, true)
        }
        const albania2008 = light.rows.find(row => row.obs.geo === "AL" && row.obs.unit === "EUR_HAB" && row.obs.time_period === "2008")
        assert.strictEqual(albania2008.value, 3100)
        assert.deepStrictEqual(albania2008.dimensions, ["Albania", "Annual", "Euro per inhabitant", "2008"])
    })

    it("region: the NUTS level of geo (countries NUTS0 ... provinces NUTS3), the code itself for aggregates", function () {
        for (const row of light.rows)
            assert.strictEqual(row.region, REGION[row.obs.geo], row.obs.geo)
        assert.deepStrictEqual(sorted(new Set(light.rows.map(row => row.obs.geo))), sorted(Object.keys(REGION)))
    })

    it("provisional values keep their flag in obs (OBS_FLAG is an attribute, not a dimension of the map)", function () {
        const flagged = EXPECTED.filter(o => o.flag)
        assert.ok(flagged.length > 0, "fixture")
        for (const o of flagged) {
            const row = light.rows.find(row => keyOfRow(row) === key(o))
            assert.strictEqual(row.obs.obs_flag, o.flag)
            assert.strictEqual(row.dimensions.length, 4)
        }
    })

    it("map, full mode (map applied by mapHandler with the registered data model): the same datapoints", async function () {
        const fullUrl = url + "&mode=full" // another distribution url, so that its map is the full one
        await c.registerMap(dmm.api, "NAMA_10R_3GDP", fullUrl, "full")
        Object.assign(full, await c.readSession(dmm.api, await c.startSession(dmm.api, fullUrl, { map: true })))
        assert.strictEqual(full.state.status, "done")
        assert.strictEqual(full.state.MAPPING_REPORT.Mapped_and_Validated_Objects, "2012-2012")
        const comparable = rows => sorted(rows.map(({ _id, reordered, ...row }) => JSON.stringify(row)))
        assert.deepStrictEqual(comparable(full.rows), comparable(light.rows))
    })

    it("parse (no map: GET /map 404 for the Source-Connector): the same observations, labels, dimensions in dataset order", async function () {
        Object.assign(parsed, await c.readSession(dmm.api, await c.startSession(dmm.api, eurostat.orionUrl("nama_10r_3gdp"), { map: false })))
        assert.strictEqual(parsed.state.status, "done")
        assert.deepStrictEqual(sorted(parsed.rows.map(keyOfRow)), sorted(EXPECTED.map(key)))
        for (const row of parsed.rows) {
            assert.strictEqual(row.region, REGION[row.obs.geo])
            // the series key order of the dataset: geo, unit, freq, then the time
            assert.deepStrictEqual(row.dimensions.slice(0, 4), [row.obsHR.geo, row.obsHR.unit, row.obsHR.freq, row.obs.time_period])
            // a parse, not a map: every field of the observation is kept, so an attribute (OBS_FLAG "p", provisional
            // value) is appended to `dimensions` too, as its code (attributes have no codelist in the DimensionList)
            if (row.obs.obs_flag) {
                assert.strictEqual(row.dimensions.length, 5)
                assert.strictEqual(row.dimensions[4], row.obs.obs_flag)
                assert.ok(row.rawDimensions.includes("obs_flag"))
            }
            else
                assert.strictEqual(row.dimensions.length, 4)
        }
    })

    it("the same dataset as GenericData (plain XML): the same observations", async function () {
        const generic = await c.readSession(dmm.api, await c.startSession(dmm.api, eurostat.genericUrl("nama_10r_3gdp"), { map: false }))
        assert.strictEqual(generic.state.status, "done")
        assert.deepStrictEqual(sorted(generic.rows.map(keyOfRow)), sorted(EXPECTED.map(key)))
        for (const row of generic.rows)
            assert.strictEqual(row.obsHR.geo, LABELS.geo[row.obs.geo])
    })

    it("structure and codelists not available: the codes instead of the labels, nothing lost", async function () {
        eurostat.datasets.nostructure = eurostat.datasets.nama_10r_3gdp // no dataflow is served for this name
        const session = await c.readSession(dmm.api, await c.startSession(dmm.api, eurostat.orionUrl("nostructure"), { map: false }))
        assert.strictEqual(session.state.status, "done")
        assert.strictEqual(session.rows.length, EXPECTED.length)
        for (const row of session.rows) {
            assert.deepStrictEqual(row.obsHR, row.obs)
            assert.ok(["geo", "unit", "freq", "time_period"].every(dim => row.rawDimensions.includes(dim)))
        }
    })

    it("a metadata distribution (the dataflow instead of the data): the session ends with an error, no datapoints", async function () {
        const metadata = eurostat.base + "/dataflow/ESTAT/nama_10r_3gdp/1.0?detail=referencepartial&references=descendants"
        const session = await c.readSession(dmm.api, await c.startSession(dmm.api, metadata, { map: false }), { timeoutMs: 20000 })
        assert.strictEqual(session.state.status, "error")
        assert.deepStrictEqual(session.rows, [])
    })
})
