/* The GUI with an SDMX source (frontend dmm.service.ts previewSdmx / transform, dmm.component.ts loadSdmxPreview):
 *  - preview: POST /api/parse?streamMode=true (multipart, waitForFeedback), the first part with GET /api/output, then
 *    GET /api/feedback?id=..&stop=true: the session ends there ("stopped by the client"), the rest is not decoded;
 *  - transform: POST /api/map/transform with the URL, decodeOptions, the map and the schema of the page
 *    (newSdmxDecode, mappingMode full): the rows mapped with that map, for sdmx-xml and sdmx-tsv.
 * The Eurostat mock serves bd_hgnace_r in the three formats (orion fixtures).
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const { connectTestDb, startDmm, startEurostat, orionManifest } = require("./helpers/harness")
const { formDataBuilder, transform } = require("./helpers/gui")
const c = require("./helpers/client")

const CODE = "bd_hgnace_r"

describe("GUI with an SDMX source (preview, transform)", function () {
    let dmm, eurostat, urls

    before(async function () {
        eurostat = await startEurostat({ fixtures: "orion" })
        // batch 300: the 1000 observations in 4 parts, so the preview stops a session that has more to decode
        dmm = await startDmm(await connectTestDb(), { batch: 300 })
        urls = {
            "sdmx-xml": eurostat.local(orionManifest().datasets[CODE].downloadURL),
            "sdmx-tsv": `${eurostat.base}/data/${CODE}?format=TSV&compressed=true`
        }
    })
    after(async function () {
        if (dmm) await dmm.stop()
        if (eurostat) await eurostat.stop()
    })

    it("preview: the first part, then stop: the session ends without decoding the rest", async function () {
        for (const [type, url] of Object.entries(urls)) {
            const form = formDataBuilder({
                sourceDataType: type,
                sourceDataURL: url,
                decodeOptions: { decodeFrom: type },
                config: { newSdmxDecode: false, waitForFeedback: true, deleteAckedParts: false, mappingReport: true, writers: [] }
            })
            const started = await c.http.post(dmm.api + "/parse?streamMode=true", form, { headers: form.getHeaders() })
            assert.strictEqual(started.status, 200, JSON.stringify(started.data))
            const id = started.data.id
            const part = await c.waitFor(async () => {
                const res = await c.getPart(dmm.api, id, 0)
                return Array.isArray(res.data) && res.data.length ? res.data : null
            }, 20000, "the first part")
            assert.strictEqual(part.length, 300, type)
            assert.ok(part[0].obs && part[0].obsHR && Array.isArray(part[0].dimensions), "rows as the mapper decodes them")
            assert.strictEqual((await c.http.get(`${dmm.api}/feedback?id=${encodeURIComponent(id)}&stop=true`)).status, 200)
            const state = await c.waitFor(async () => {
                const s = await c.getState(dmm.api, id)
                return s?.completed ? s : null
            }, 10000, "the end of the session")
            assert.strictEqual(state.status, "error")
            assert.match(String(state.error), /stopped by the client after part 1/)
            assert.strictEqual(state.parts, 1, type + ": one part decoded, not four")
        }
    })

    it("transform: the URL decoded and mapped with the map and the schema of the page", async function () {
        const dataModel = {
            $schema: "https://json-schema.org/draft/2020-12/schema",
            type: "object",
            properties: {
                region: { type: "string" },
                regionName: { type: "string" },
                indicator: { type: "string" },
                year: { type: "string" },
                amount: { type: "number" }
            }
        }
        const mapData = { region: "obs.geo", regionName: "obsHR.geo", indicator: "obs.indic_sbs", year: "obs.time_period", amount: "value" }
        const results = {}
        for (const [type, url] of Object.entries(urls)) {
            const res = await transform(dmm.api, {
                sourceDataType: type,
                sourceDataURL: url,
                decodeOptions: { decodeFrom: type },
                mapData,
                dataModel,
                config: { NGSI_entity: false, writers: [], mappingReport: true, newSdmxDecode: true, mappingMode: "full", disableAjv: true }
            })
            assert.strictEqual(res.status, 200, JSON.stringify(res.data))
            const session = await c.readSession(dmm.api, res.data.id)
            assert.strictEqual(session.state.status, "done", type + ": " + JSON.stringify(session.state))
            assert.strictEqual(session.rows.length, 1000, type)
            results[type] = session.rows
        }
        const sample = results["sdmx-xml"].find(row => row.region === "AT" && row.amount !== undefined)
        assert.ok(sample, "AT mapped")
        assert.strictEqual(sample.regionName, "Austria")
        assert.ok(/^\d{4}$/.test(sample.year))
        const comparable = rows => rows.map(r => JSON.stringify([r.region, r.regionName, r.indicator, r.year, r.amount])).sort()
        assert.deepStrictEqual(comparable(results["sdmx-tsv"]), comparable(results["sdmx-xml"]))
    })
})
