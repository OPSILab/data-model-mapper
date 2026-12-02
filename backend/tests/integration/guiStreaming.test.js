/* Streaming GUI -> mapper: what the Data Model Mapper frontend does when it transforms (dmm.component.ts transform():
 * POST /api/map/transform?streamMode=true, then an EventSource on GET /api/report until `close`).
 * The real mapper runs in a child process on a dedicated MongoDB database (see helpers/harness.js):
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const http = require("http")
const { connectTestDb, startDmm } = require("./helpers/harness")
const { transform, readEvents } = require("./helpers/gui")

const ROWS = 3000
const rows = Array.from({ length: ROWS }, (_, i) => ({ name: "n" + i, value: String(i) }))
// a body like the GUI's: inline source, map, data model, transform settings
const body = (extra = {}) => ({
    sourceDataType: "json",
    sourceData: rows,
    mapData: { name: "name", amount: "value" },
    dataModel: {
        $schema: "https://json-schema.org/draft/2020-12/schema",
        type: "object",
        properties: { name: { type: "string" }, amount: { type: "number" } }
    },
    config: { NGSI_entity: false, writers: [], mappingReport: true },
    ...extra
})

// a source served by url after a delay: the session stays "starting" while it downloads
function slowSource(delayMs, payload, status = 200) {
    const server = http.createServer((req, res) => setTimeout(() => {
        res.writeHead(status, { "Content-Type": "application/json" })
        res.end(JSON.stringify(payload))
    }, delayMs))
    return new Promise(resolve => server.listen(0, "127.0.0.1", () => resolve({
        url: `http://127.0.0.1:${server.address().port}/rows.json`,
        stop: () => new Promise(done => server.close(done))
    })))
}

describe("streaming GUI -> mapper (POST transform?streamMode=true + SSE /api/report)", function () {
    let dmm

    before(async function () {
        dmm = await startDmm(await connectTestDb())
    })
    after(async function () {
        if (dmm) await dmm.stop()
    })

    it("answers { id } at once, then the event stream carries the whole output and closes", async function () {
        const res = await transform(dmm.api, body())
        assert.strictEqual(res.status, 200)
        assert.ok(res.data.id, "an id to follow")
        const { events, malformed } = await readEvents(dmm.api, res.data.id)
        assert.deepStrictEqual(malformed, [])
        assert.deepStrictEqual(events[events.length - 1], { close: "now closing" })
        const output = events[events.length - 2].message
        assert.ok(Array.isArray(output), "the last message before close is the output")
        assert.strictEqual(output.length, ROWS + 1)
        assert.deepStrictEqual(output[0], { name: "n0", amount: 0 })
        assert.deepStrictEqual(output[ROWS - 1], { name: "n" + (ROWS - 1), amount: ROWS - 1 })
        const report = output[ROWS].MAPPING_REPORT
        assert.strictEqual(report.Processed_objects, ROWS)
        assert.strictEqual(report.Mapped_and_Validated_Objects, `${ROWS}-${ROWS}`)
        assert.strictEqual(report.outputId, res.data.id)
        // progress events, if any arrived before the end: the report with the total still unknown
        for (const event of events.slice(0, -2))
            assert.ok(event.message?.MAPPING_REPORT, "progress event: " + JSON.stringify(event).slice(0, 200))
    })

    it("the streamed output is the one the synchronous call returns", async function () {
        const streamed = await transform(dmm.api, body())
        const { events } = await readEvents(dmm.api, streamed.data.id)
        const sync = await transform(dmm.api, body(), { streamMode: false })
        assert.strictEqual(sync.status, 200)
        assert.strictEqual(sync.headers["x-output-count"], String(ROWS))
        const strip = output => output.slice(0, -1) // the report differs by its outputId
        assert.deepStrictEqual(strip(events[events.length - 2].message), strip(sync.data))
    })

    it("a source slow to download: the 'starting' events are valid SSE and the output still arrives", async function () {
        const source = await slowSource(2500, rows.slice(0, 10))
        try {
            const res = await transform(dmm.api, body({ sourceData: undefined, sourceDataURL: source.url }))
            const { events, malformed } = await readEvents(dmm.api, res.data.id)
            assert.deepStrictEqual(malformed, [], "every event must be readable by an EventSource")
            assert.ok(events.some(event => event.message?.status === "starting"), "the GUI is told the mapping is starting")
            const output = events[events.length - 2].message
            assert.strictEqual(output.length, 11)
            assert.deepStrictEqual(events[events.length - 1], { close: "now closing" })
        } finally {
            await source.stop()
        }
    })

    it("a mapping that fails: the GUI gets the error, then close", async function () {
        const source = await slowSource(0, { message: "gone" }, 404)
        try {
            const res = await transform(dmm.api, body({ sourceData: undefined, sourceDataURL: source.url }))
            const { events, malformed } = await readEvents(dmm.api, res.data.id)
            assert.deepStrictEqual(malformed, [])
            assert.deepStrictEqual(events[events.length - 1], { close: "now closing" })
            assert.match(String(events[events.length - 2].message?.error), /404/)
        } finally {
            await source.stop()
        }
    })

    it("an unknown id: one message and close, no hanging stream", async function () {
        const { events } = await readEvents(dmm.api, "never-existed", "test-token", 10000)
        assert.deepStrictEqual(events[events.length - 1], { close: "now closing" })
    })

    it("synchronous transform with mappingReport off: answered, with X-Output-Count", async function () {
        const res = await transform(dmm.api, body({ config: { NGSI_entity: false, writers: [], mappingReport: false } }), { streamMode: false })
        assert.strictEqual(res.status, 200)
        assert.strictEqual(res.data.length, ROWS)
        assert.ok(!res.data[ROWS - 1].MAPPING_REPORT)
        assert.strictEqual(res.headers["x-output-count"], String(ROWS))
    })
})

describe("streaming GUI -> mapper with the sessions in MongoDB only (sessionLocation.mongo, no session file)", function () {
    let dmm

    before(async function () {
        dmm = await startDmm(await connectTestDb(), { sessionLocation: { filesystem: false, mongo: true } })
    })
    after(async function () {
        if (dmm) await dmm.stop()
    })

    it("the event stream reads the output from the session document", async function () {
        const res = await transform(dmm.api, body())
        const { events, malformed } = await readEvents(dmm.api, res.data.id)
        assert.deepStrictEqual(malformed, [])
        const output = events[events.length - 2].message
        assert.ok(Array.isArray(output), "output, not 'Strange, no data': " + JSON.stringify(output).slice(0, 100))
        assert.strictEqual(output.length, ROWS + 1)
        assert.deepStrictEqual(output[0], { name: "n0", amount: 0 })
        assert.strictEqual(output[ROWS].MAPPING_REPORT.Processed_objects, ROWS)
    })

    it("a session beyond 16 MB (rows moved to its output collection): the output is put back together, report last", async function () {
        const BIG = 300
        const text = "x".repeat(60000) // ~18 MB of output
        const big = Array.from({ length: BIG }, (_, i) => ({ name: "n" + i, value: String(i), note: text }))
        const res = await transform(dmm.api, body({
            sourceData: big,
            mapData: { name: "name", amount: "value", note: "note" },
            dataModel: { $schema: "https://json-schema.org/draft/2020-12/schema", type: "object", properties: { name: { type: "string" }, amount: { type: "number" }, note: { type: "string" } } }
        }))
        const { events, malformed } = await readEvents(dmm.api, res.data.id)
        assert.deepStrictEqual(malformed, [])
        const output = events[events.length - 2].message
        assert.strictEqual(output.length, BIG + 1)
        assert.deepStrictEqual(output.slice(0, BIG).map(row => row.amount), Array.from({ length: BIG }, (_, i) => i))
        assert.strictEqual(output[0].note.length, text.length)
        assert.strictEqual(output[BIG].MAPPING_REPORT.Processed_objects, BIG)
    })
})
