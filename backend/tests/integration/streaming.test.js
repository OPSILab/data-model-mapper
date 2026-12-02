/* Streaming Source-Connector -> mapper: the protocol of docs/streaming-sessions.md, driven as the Source-Connector of
 * the Query Engine Suite drives it (readMappingSession: GET /output, GET /feedback, GET /reportSync), on the Eurostat
 * datasets that Orion points to, served by a local "Eurostat" (helpers/harness.js startEurostat).
 * Parts of 500 rows: the 2012 observations of the fixture make 5 parts (4 x 500 + 12).
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const fs = require("fs")
const path = require("path")
const mongoose = require("mongoose")
const { connectTestDb, startDmm, startEurostat } = require("./helpers/harness")
const c = require("./helpers/client")

const OBSERVATIONS = 2012
const BATCH = 500
const PARTS = [500, 500, 500, 500, 12]

describe("streaming Source-Connector -> mapper, parts on the filesystem", function () {
    let dmm, eurostat, url
    const partFile = (id, n) => path.join(dmm.workDir, "output", id, n + ".json")

    before(async function () {
        eurostat = await startEurostat()
        dmm = await startDmm(await connectTestDb(), { batch: BATCH, sessionLocation: { filesystem: true, mongo: false } })
        url = eurostat.orionUrl("nama_10r_3gdp")
        await c.registerMap(dmm.api, "NAMA_10R_3GDP", url)
    })
    after(async function () {
        if (dmm) await dmm.stop()
        if (eurostat) await eurostat.stop()
    })

    for (const map of [true, false])
        it(`${map ? "map" : "parse"}: every part read once, in order, nothing lost, totals in /reportSync`, async function () {
            const id = await c.startSession(dmm.api, url, { map })
            const session = await c.readSession(dmm.api, id)
            assert.deepStrictEqual(session.parts, PARTS)
            assert.strictEqual(session.rows.length, OBSERVATIONS)
            assert.strictEqual(session.state.status, "done")
            assert.strictEqual(session.state.parts, PARTS.length)
            assert.strictEqual(session.state.MAPPING_REPORT.Processed_objects, OBSERVATIONS)
            // the same observation never comes twice
            const keys = session.rows.map(row => JSON.stringify(row.obs))
            assert.strictEqual(new Set(keys).size, OBSERVATIONS)
            // while running the total is unknown ("?"), it is filled once completed
            for (const state of session.states.filter(state => state.status === "running"))
                assert.match(state.MAPPING_REPORT.Mapped_and_Validated_Objects, /-\?$/)
        })

    it("waitForFeedback: part n+1 is not written before the feedback for part n", async function () {
        const id = await c.startSession(dmm.api, url, { map: true })
        await c.waitFor(async () => (await c.getPart(dmm.api, id, 0)).data.length, 20000, "part 1")
        await c.sleep(1500)
        assert.strictEqual(fs.existsSync(partFile(id, 2)), false, "part 2 written without feedback")
        assert.strictEqual((await c.getState(dmm.api, id)).parts, 1)
        await c.sendFeedback(dmm.api, id, 1)
        await c.waitFor(() => fs.existsSync(partFile(id, 2)), 20000, "part 2 after the feedback")
        await c.readSession(dmm.api, id, { startIndex: 1 }) // let it end
    })

    it("a repeated feedback (client retry) does not unblock the following part", async function () {
        const id = await c.startSession(dmm.api, url, { map: true })
        await c.waitFor(async () => (await c.getPart(dmm.api, id, 0)).data.length, 20000, "part 1")
        await c.sendFeedback(dmm.api, id, 1)
        await c.waitFor(async () => (await c.getPart(dmm.api, id, 1)).data.length, 20000, "part 2")
        await c.sendFeedback(dmm.api, id, 1) // the retry of a feedback that did arrive
        await c.sleep(1500)
        assert.strictEqual(fs.existsSync(partFile(id, 3)), false, "part 3 written on a repeated feedback")
        assert.strictEqual((await c.getState(dmm.api, id)).parts, 2)
        await c.sendFeedback(dmm.api, id, 2)
        await c.waitFor(() => fs.existsSync(partFile(id, 3)), 20000, "part 3")
        await c.readSession(dmm.api, id, { startIndex: 2 })
    })

    it("deleteAckedParts: an acknowledged part is emptied, a part read again before the feedback is whole", async function () {
        const id = await c.startSession(dmm.api, url, { map: true })
        const first = (await c.waitFor(async () => {
            const part = (await c.getPart(dmm.api, id, 0)).data
            return part.length ? part : null
        }, 20000, "part 1"))
        assert.deepStrictEqual((await c.getPart(dmm.api, id, 0)).data, first, "re-read before the feedback")
        await c.sendFeedback(dmm.api, id, 1)
        await c.waitFor(() => fs.readFileSync(partFile(id, 1), "utf8") === "[]", 20000, "part 1 emptied")
        assert.deepStrictEqual((await c.getPart(dmm.api, id, 0)).data, [], "a late read gets an empty part")
        await c.readSession(dmm.api, id, { startIndex: 1 })
    })

    it("without deleteAckedParts the parts stay whole", async function () {
        const id = await c.startSession(dmm.api, url, { map: true, config: { deleteAckedParts: false } })
        await c.readSession(dmm.api, id)
        for (let n = 1; n <= PARTS.length; n++)
            assert.strictEqual(JSON.parse(fs.readFileSync(partFile(id, n), "utf8")).length, PARTS[n - 1])
    })

    it("the client stops sending feedback: the session ends with an error after streamFeedbackTimeoutMs", async function () {
        const id = await c.startSession(dmm.api, url, { map: true, config: { streamFeedbackTimeoutMs: 1500 } })
        const session = await c.readSession(dmm.api, id, { feedback: false, timeoutMs: 30000 })
        assert.strictEqual(session.state.status, "error")
        assert.match(session.state.error, /no feedback for part 1/)
        assert.deepStrictEqual(session.parts, [BATCH])
    })

    it("a dataset Eurostat does not have (404): the session ends with the error, it does not stay 'starting'", async function () {
        // the map case with a map registered for that url: without one the mapper answers "No map found" (and the
        // Source-Connector would have parsed instead, after GET /map 404)
        await c.registerMap(dmm.api, "NAMA_10R_3GDP", eurostat.orionUrl("not_a_dataset"))
        for (const map of [true, false]) {
            const id = await c.startSession(dmm.api, eurostat.orionUrl("not_a_dataset"), { map })
            const session = await c.readSession(dmm.api, id, { timeoutMs: 20000 })
            assert.strictEqual(session.state.status, "error", JSON.stringify(session.state))
            assert.match(session.state.error, /404/)
            assert.deepStrictEqual(session.rows, [])
        }
    })

    it("a configuration the mapper refuses (unknown data model): the session ends with the error", async function () {
        // the new SDMX decoding (cli/setup.js), a map given inline and a data model name the mapper does not have
        const res = await c.http.post(dmm.api + "/map/transform", {
            sourceDataType: "sdmx-xml", sourceDataURL: url, decodeOptions: { decodeFrom: "sdmx-xml" },
            dataModelIn: "NoSuchDataModel", mapData: { a: "a" }, config: { newSdmxDecode: true }
        }, { params: { streamMode: true } })
        const session = await c.readSession(dmm.api, res.data.id, { timeoutMs: 20000 })
        assert.strictEqual(session.state.status, "error", JSON.stringify(session.state))
    })

    it("the same request without streamMode and with mappingReport off is answered (no hanging client)", async function () {
        const body = c.sourceConnectorBody(url, { map: true, config: { mappingReport: false, waitForFeedback: false, deleteAckedParts: false } })
        const res = await c.http.post(dmm.api + "/map/transform", body, { timeout: 30000 })
        assert.strictEqual(res.status, 200)
        assert.ok(Array.isArray(res.data))
        assert.strictEqual(res.headers["x-output-count"], String(res.data.length))
    })

    it("/reportSync of an id never seen: { data: 'No data' }", async function () {
        assert.deepStrictEqual(await c.getState(dmm.api, "never-existed"), { data: "No data" })
    })

    it("the session file is written at the end and GET /api/session returns it", async function () {
        const id = await c.startSession(dmm.api, url, { map: true })
        await c.readSession(dmm.api, id)
        const session = (await c.http.get(dmm.api + "/session", { params: { id } })).data
        assert.strictEqual(session.outputID, id)
        assert.ok(fs.existsSync(path.join(dmm.workDir, "output", "output" + id + ".json")))
    })
})

describe("streaming Source-Connector -> mapper, parts in MongoDB", function () {
    let dmm, eurostat, url

    before(async function () {
        eurostat = await startEurostat()
        dmm = await startDmm(await connectTestDb(), { batch: BATCH, sessionLocation: { filesystem: false, mongo: true } })
        url = eurostat.orionUrl("nama_10r_3gdp")
        await c.registerMap(dmm.api, "NAMA_10R_3GDP", url)
    })
    after(async function () {
        if (dmm) await dmm.stop()
        if (eurostat) await eurostat.stop()
    })

    for (const map of [true, false])
        it(`${map ? "map" : "parse"}: parts read by lastId, nothing lost; session document linked to its output collection`, async function () {
            const id = await c.startSession(dmm.api, url, { map })
            const session = await c.readSession(dmm.api, id)
            assert.deepStrictEqual(session.parts, PARTS)
            assert.strictEqual(session.rows.length, OBSERVATIONS)
            assert.strictEqual(new Set(session.rows.map(row => String(row._id))).size, OBSERVATIONS)
            const doc = await c.waitFor(() => mongoose.connection.db.collection("sessions").findOne({ sessionId: id }), 10000, "session document")
            assert.strictEqual(doc.selfContained, false)
            assert.strictEqual(await mongoose.connection.db.collection(doc.outputCollection).countDocuments(), OBSERVATIONS)
        })

    it("waitForFeedback holds the next part in MongoDB too", async function () {
        const id = await c.startSession(dmm.api, url, { map: true })
        await c.waitFor(async () => (await c.getPart(dmm.api, id, 0)).data.length, 20000, "part 1")
        await c.sleep(1500)
        assert.strictEqual((await c.getState(dmm.api, id)).parts, 1)
        await c.readSession(dmm.api, id)
    })
})
