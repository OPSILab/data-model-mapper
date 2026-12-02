/* Asynchronous answers of the Eurostat API: for some data queries (fair-use limits, extractions not ready) Eurostat
 * sends, instead of the data, a SOAP envelope "queued" with a key; the data comes from /1.0/async/data/<key> once
 * /1.0/async/status/<key> says AVAILABLE. Errors come as a SOAP Fault. The mock of helpers/harness.js answers that way
 * for the datasets put in asyncDatasets / faults. Polling: every 200 ms, at most 5 s (the harness config).
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const { connectTestDb, startDmm, startEurostat } = require("./helpers/harness")
const c = require("./helpers/client")

const OBSERVATIONS = 2012 // the default fixture, NAMA_10R_3GDP slice

describe("asynchronous answers of Eurostat", function () {
    let dmm, eurostat

    before(async function () {
        eurostat = await startEurostat()
        dmm = await startDmm(await connectTestDb(), { batch: 500 })
    })
    after(async function () {
        if (dmm) await dmm.stop()
        if (eurostat) await eurostat.stop()
    })

    // the same dataset under another code, answered asynchronously
    const asyncDataset = (code, plan) => {
        eurostat.datasets[code] = eurostat.datasets.nama_10r_3gdp
        eurostat.asyncDatasets[code] = plan
        return eurostat.orionUrl(code)
    }
    const asked = (code, kind) => eurostat.requests.filter(request => request.includes(`/1.0/async/${kind}/async-${code}`)).length

    for (const map of [false, true])
        it(`${map ? "map" : "parse"}: queued, then PROCESSING, then AVAILABLE: the data is downloaded and mapped as usual`, async function () {
            const code = "queued_" + (map ? "map" : "parse")
            const url = asyncDataset(code, { processing: 2, final: "AVAILABLE" })
            if (map)
                await c.registerMap(dmm.api, "NAMA_10R_3GDP", url)
            const session = await c.readSession(dmm.api, await c.startSession(dmm.api, url, { map }))
            assert.strictEqual(session.state.status, "done", JSON.stringify(session.state))
            assert.strictEqual(session.rows.length, OBSERVATIONS)
            assert.strictEqual(asked(code, "status"), 3)
            assert.strictEqual(asked(code, "data"), 1)
            assert.ok(session.rows.every(row => row.survey === "NAMA_10R_3GDP"))
        })

    it("the extraction expires: the session ends with the error, no datapoints (no empty 'done')", async function () {
        const url = asyncDataset("queued_expired", { processing: 1, final: "EXPIRED" })
        const session = await c.readSession(dmm.api, await c.startSession(dmm.api, url), { timeoutMs: 20000 })
        assert.strictEqual(session.state.status, "error")
        assert.match(session.state.error, /EXPIRED/)
        assert.deepStrictEqual(session.rows, [])
        assert.strictEqual(asked("queued_expired", "data"), 0)
    })

    it("the extraction never gets ready: the session ends with an error after eurostatAsync.timeoutMs", async function () {
        const url = asyncDataset("queued_forever", { final: null })
        const session = await c.readSession(dmm.api, await c.startSession(dmm.api, url), { timeoutMs: 30000 })
        assert.strictEqual(session.state.status, "error")
        assert.match(session.state.error, /not ready/)
        assert.deepStrictEqual(session.rows, [])
    })

    it("a SOAP Fault instead of the data (NO_RESULTS): the session ends with that error", async function () {
        eurostat.faults.no_results = "NO_RESULTS: The query that has been sent did not return any results."
        const session = await c.readSession(dmm.api, await c.startSession(dmm.api, eurostat.orionUrl("no_results")), { timeoutMs: 20000 })
        assert.strictEqual(session.state.status, "error")
        assert.match(session.state.error, /NO_RESULTS/)
        assert.deepStrictEqual(session.rows, [])
    })
})
