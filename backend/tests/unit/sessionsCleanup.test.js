/* Sessions: synchronous response, persistence in MongoDB beyond 16 MB, cleanup of empty outputs and of storage
 * beyond the limits. Unit tests on utils.js / controller.js / streamFeedback.js, no server needed.
 *
 * They need a MongoDB and work on a DEDICATED database, which they drop at the start:
 *   DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_cleanup_test \
 *     npm run test:unit   (node --test, the test runner of Node.js: no dependencies)
 * Without DMM_TEST_MONGO: config.mongo with "_cleanup_test" appended to the database name. A database whose
 * name does not end with "test" is refused.
 * The filesystem part runs in a temporary directory: utils works on ./output relative to the cwd.
 */
const { describe, it, before, after } = require("node:test")
const assert = require("assert")
const fs = require("fs")
const os = require("os")
const path = require("path")
const crypto = require("crypto")
const mongoose = require("mongoose")
const config = require("../../config")
const utils = require("../../src/utils/utils")
const Session = require("../../src/server/api/models/session")
const Output = require("../../src/server/api/models/output")
const { outputForResponse, sendOutputWithCount } = require("../../src/server/api/controllers/controller")._internals
const { waitForFeedback, noteOutputPartWritten } = require("../../src/utils/streamFeedback")

function testMongoUrl() {
    if (process.env.DMM_TEST_MONGO)
        return process.env.DMM_TEST_MONGO
    const url = new URL(config.mongo)
    url.pathname = "/" + (url.pathname.replace("/", "") || "DataModelMapper") + "_cleanup_test"
    return url.toString()
}

// minimal express-like response
function fakeRes(dmm) {
    const res = {
        headers: {}, statusCode: 200, headersSent: false, body: undefined, dmm,
        set(k, v) { this.headers[k] = v; return this },
        append(k, v) { this.headers[k] = v; return this },
        status(code) { this.statusCode = code; return this },
        send(body) { if (this.headersSent) throw new Error("ERR_HTTP_HEADERS_SENT"); this.body = body; this.headersSent = true; return this }
    }
    return res
}

const collectionExists = async name => (await mongoose.connection.db.listCollections({ name }).toArray()).length > 0
// an empty collection; MongoDB < 7 refuses createCollection on an existing one (NamespaceExists)
async function createEmpty(name) {
    try {
        await mongoose.connection.db.createCollection(name)
    } catch (error) {
        if (error.code !== 48) throw error
    }
}
const randomRow = (i, bytes) => ({ id: "row" + i, payload: crypto.randomBytes(bytes).toString("base64") })

describe("sessions", function () {
    const saved = {}
    const keys = ["sessionLocation", "mongoMaxStorageMB", "fileMaxStorageMB", "enableSessions", "manualCheckMaximumSpaceOverflow", "forceInitAfterMapping", "batch"]
    let cwd, tmp

    before(async function () {
        const url = testMongoUrl()
        const dbName = new URL(url).pathname.replace("/", "")
        if (!/test$/i.test(dbName))
            throw new Error(`Refusing to run on database "${dbName}": its name must end with "test"`)
        await mongoose.connect(url)
        await mongoose.connection.db.dropDatabase()
        for (const k of keys) saved[k] = config[k]
        config.mongoMaxStorageMB = 1e6
        config.fileMaxStorageMB = 1e6
        cwd = process.cwd()
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dmm-sessions-"))
        process.chdir(tmp)
        fs.mkdirSync("./output")
        if (!process.dataModelMapper)
            process.dataModelMapper = {}
    })

    after(async function () {
        for (const k of keys) config[k] = saved[k]
        process.chdir(cwd)
        fs.rmSync(tmp, { recursive: true, force: true })
        await mongoose.connection.db.dropDatabase()
        await mongoose.disconnect()
    })

    describe("synchronous response with mappingReport off", function () {
        it("answers the client even when the output is left empty", async function () {
            const cfg = {
                mode: "server", mappingReport: false, rowNumber: 0, validCount: 0, unvalidCount: 0, writers: [],
                sessionLocation: { filesystem: false, mongo: false }, manualCheckMaximumSpaceOverflow: true,
                forceInitAfterMapping: false, enableSessions: false
            }
            const res = fakeRes({ outputID: "sync1", source: {}, outputFile: undefined, config: cfg })
            // what the controller's 'message' listener does on "delete"
            res.dmm.deleteSession = () => { res.dmm.sessionClosed = true; sendOutputWithCount(res, outputForResponse(res, cfg)) }
            await utils.printFinalReportAndSendResponse(null, null, cfg, res)
            assert.deepStrictEqual(res.body, [])
            assert.strictEqual(res.headers["X-Output-Count"], "0")
            // the expression it replaced, on the same state: this is the TypeError that left the client hanging
            const old = () => ((cfg.mappingReport !== false && config.mappingReport) || !res.dmm.outputFile[res.dmm.outputFile.length - 1]["MAPPING_REPORT"])
            assert.throws(old, TypeError)
        })

        it("closes the session with an error when finalizing throws", async function () {
            const cfg = { mode: "server", mappingReport: true, rowNumber: 1, validCount: 1, unvalidCount: 0, writers: [], rowStart: 0 }
            let closedWith
            const res = fakeRes({ outputID: "sync2", source: {}, outputFile: [{ a: 1 }] })
            res.set = () => { throw new Error("boom") } // any throw in sendOutput before deleteSession
            res.dmm.deleteSession = error => { res.dmm.sessionClosed = true; closedWith = error || "ok" }
            await utils.printFinalReportAndSendResponse(null, null, cfg, res)
            assert.ok(closedWith instanceof Error, "deleteSession must be called with the error")
        })

        it("X-Output-Count counts the objects, not the report", function () {
            const out = [{ a: 1 }, { a: 2 }, { MAPPING_REPORT: {}, ORION_REPORT: "x" }]
            const res = fakeRes({ outputFile: out })
            sendOutputWithCount(res, outputForResponse(res, { mappingReport: true }))
            assert.strictEqual(res.body.length, 3)
            assert.strictEqual(res.headers["X-Output-Count"], "2")
            const res2 = fakeRes({ outputFile: out })
            sendOutputWithCount(res2, outputForResponse(res2, { mappingReport: false }))
            assert.strictEqual(res2.body.length, 2)
            assert.strictEqual(res2.headers["X-Output-Count"], "2")
        })
    })

    describe("session larger than 16 MB", function () {
        it("stores a small session as before, inline", async function () {
            const id = "small1"
            await utils.persistSessionToMongo(id, { outputID: id, outputFile: [{ a: 1 }, { MAPPING_REPORT: {} }] }, config)
            const s = await Session.findOne({ sessionId: id }).lean()
            assert.strictEqual(s.data.outputFile.length, 2)
            assert.strictEqual(s.selfContained, true)
            assert.strictEqual(s.outputCollection, utils.outputCollectionName(id))
        })

        it("moves the rows to the output collection and keeps the report", async function () {
            const id = "Big@Mail.it1700000000000abc" // capitals and a final letter: collection name differs from "output" + id
            const rows = Array.from({ length: 2000 }, (_, i) => randomRow(i, 7500)) // ~20 MB
            const report = { MAPPING_REPORT: { Processed_objects: 2000 }, ORION_REPORT: "Orion writer not enabled" }
            const dmm = { outputID: id, outputFile: [{ id }, ...rows, report], config: { batch: 500 } }
            await utils.persistSessionToMongo(id, dmm, { batch: 500 })
            const s = await Session.findOne({ sessionId: id }).lean()
            assert.ok(s, "session saved")
            assert.deepStrictEqual(s.data.outputFile, [report])
            assert.strictEqual(s.data.outputStoredInCollection, true)
            assert.strictEqual(s.data.outputCount, 2000)
            assert.strictEqual(s.selfContained, false)
            assert.notStrictEqual(s.outputCollection, "output" + id)
            assert.strictEqual(await Output(id).countDocuments(), 2000)
            assert.strictEqual(dmm.outputFile.length, 2002, "res.dmm untouched: the sync response still needs it")
        })

        it("does not copy rows already written to the collection (SDMX full mode)", async function () {
            const id = "sdmxfull1"
            await Output(id).insertMany([{ x: 1 }, { x: 2 }, { x: 3 }])
            const rows = Array.from({ length: 1200 }, (_, i) => randomRow(i, 15000)) // ~24 MB
            await utils.persistSessionToMongo(id, { outputID: id, outputFile: rows }, config)
            const s = await Session.findOne({ sessionId: id }).lean()
            assert.strictEqual(s.data.outputCount, 3)
            assert.strictEqual(await Output(id).countDocuments(), 3)
        })

        it("omits the heaviest fields when the output alone was not enough", async function () {
            const id = "heavy1"
            const dmm = { outputID: id, outputFile: [{ MAPPING_REPORT: {} }], source: { data: crypto.randomBytes(13 * 1024 * 1024).toString("base64") }, config: { a: 1 } }
            await utils.persistSessionToMongo(id, dmm, config)
            const s = await Session.findOne({ sessionId: id }).lean()
            assert.deepStrictEqual(s.data.omittedFields, ["source"])
            assert.deepStrictEqual(s.data.config, { a: 1 })
        })
    })

    describe("cleanup of empty outputs (MongoDB)", function () {
        before(async function () {
            await mongoose.connection.db.dropDatabase()
        })

        it("deletes sessions whose output collection is empty or missing, and keeps the others", async function () {
            const db = mongoose.connection.db
            const mk = async (id, outputFile, opts = {}) => {
                const doc = { sessionId: id, data: { outputID: id, outputFile } }
                if (!opts.legacy) {
                    doc.outputCollection = utils.outputCollectionName(id)
                    doc.selfContained = utils.hasOwnOutputRows(outputFile, id)
                }
                await Session.insertMany([doc])
                if (opts.rows) await Output(id).insertMany(opts.rows)
                if (opts.emptyCollection) await createEmpty(utils.outputCollectionName(id))
            }
            const report = { MAPPING_REPORT: { Processed_objects: 1 } }
            await mk("missing1", [{ id: "missing1" }, report])
            await mk("Empty1x", [{ id: "Empty1x" }, report], { emptyCollection: true })
            await mk("full1", [{ id: "full1" }, report], { rows: [{ a: 1 }] })
            await mk("inline1", [{ a: 1 }, report])
            await mk("legacy1", [{ id: "legacy1" }, report], { legacy: true })
            await mk("running1", [report], { emptyCollection: true })
            await mk("finalizing1", [report], { emptyCollection: true })
            await createEmpty("outputorphanempty1")
            await Output("orphanfull1").insertMany([{ a: 1 }])

            utils.markSessionActive("running1")
            try {
                await utils.checkMaximumSpaceOverflow("finalizing1")
            } finally {
                utils.markSessionEnded("running1")
            }
            const left = (await Session.find({}, { sessionId: 1 }).lean()).map(s => s.sessionId).sort()
            assert.deepStrictEqual(left, ["finalizing1", "full1", "inline1", "running1"])
            assert.strictEqual(await collectionExists(utils.outputCollectionName("Empty1x")), false)
            assert.strictEqual(await collectionExists(utils.outputCollectionName("running1")), true)
            assert.strictEqual(await collectionExists("outputorphanempty1"), false)
            assert.strictEqual(await collectionExists(utils.outputCollectionName("orphanfull1")), true, "non-empty orphans only go beyond the limit")
        })
    })

    describe("storage beyond the limit (MongoDB)", function () {
        before(async function () {
            await mongoose.connection.db.dropDatabase()
        })
        after(function () {
            config.mongoMaxStorageMB = 1e6
        })

        it("frees the other sessions and keeps the running / finalizing ones", async function () {
            const fill = async id => {
                await Output(id).insertMany(Array.from({ length: 40 }, (_, i) => randomRow(i, 100000))) // ~5 MB
                await Session.insertMany([{ sessionId: id, outputCollection: utils.outputCollectionName(id), selfContained: false, data: { outputID: id, outputFile: [{ MAPPING_REPORT: {} }] } }])
            }
            await fill("old1")
            await fill("streaming1")
            await fill("justdone1")
            await Output("runningnosession1").insertMany(Array.from({ length: 40 }, (_, i) => randomRow(i, 100000)))
            config.mongoMaxStorageMB = 1
            utils.markSessionActive("streaming1")
            utils.markSessionActive("runningnosession1")
            try {
                await utils.checkMaximumSpaceOverflow("justdone1")
            } finally {
                utils.markSessionEnded("streaming1")
                utils.markSessionEnded("runningnosession1")
            }
            const left = (await Session.find({}, { sessionId: 1 }).lean()).map(s => s.sessionId).sort()
            assert.deepStrictEqual(left, ["justdone1", "streaming1"])
            assert.strictEqual(await collectionExists(utils.outputCollectionName("old1")), false)
            for (const id of ["streaming1", "justdone1", "runningnosession1"])
                assert.strictEqual(await collectionExists(utils.outputCollectionName(id)), true, id + " must be kept")
        })
    })

    describe("cleanup of empty output folders (filesystem)", function () {
        before(async function () {
            await mongoose.connection.db.dropDatabase()
        })

        const part = (id, n, content) => { fs.mkdirSync("./output/" + id, { recursive: true }); fs.writeFileSync(`./output/${id}/${n}.json`, content) }
        const session = (id, outputFile) => fs.writeFileSync(`./output/output${id}.json`, JSON.stringify({ outputID: id, outputFile }))

        it("removes empty folders, and their session unless it carries its own rows", async function () {
            const report = { MAPPING_REPORT: { Processed_objects: 1 } }
            part("acked1", 1, "[]"); part("acked1", 2, "[]"); session("acked1", [{ id: "acked1" }, report])
            fs.mkdirSync("./output/emptyinline1"); session("emptyinline1", [{ a: 1 }, report])
            part("data1", 1, JSON.stringify([{ a: 1 }])); session("data1", [{ id: "data1" }, report])
            part("streaming2", 1, "[]") // running, no session file yet
            part("finalizing2", 1, "[]"); session("finalizing2", [report])
            session("csvempty1", [report]) // zero rows, never had a folder
            session("csv1", [{ a: 1 }, report])

            utils.markSessionActive("streaming2")
            try {
                await utils.checkMaximumSpaceOverflow("finalizing2")
            } finally {
                utils.markSessionEnded("streaming2")
            }
            const exists = p => fs.existsSync("./output/" + p)
            assert.strictEqual(exists("acked1"), false)
            assert.strictEqual(exists("outputacked1.json"), false)
            assert.strictEqual(exists("emptyinline1"), false)
            assert.strictEqual(exists("outputemptyinline1.json"), true, "self-contained session kept")
            assert.strictEqual(exists("data1/1.json"), true)
            assert.strictEqual(exists("outputdata1.json"), true)
            assert.strictEqual(exists("streaming2/1.json"), true, "running session kept")
            assert.strictEqual(exists("finalizing2/1.json"), true)
            assert.strictEqual(exists("outputfinalizing2.json"), true)
            assert.strictEqual(exists("outputcsvempty1.json"), false)
            assert.strictEqual(exists("outputcsv1.json"), true)
        })
    })

    describe("streamed output beyond the limit", function () {
        it("warns once and counts only the space still taken", async function () {
            const id = "stream3"
            const cfg = { sessionLocation: { filesystem: true }, fileMaxStorageMB: 0.001, deleteAckedParts: true, waitForFeedback: true }
            part2000()
            function part2000() { fs.mkdirSync("./output/" + id, { recursive: true }); fs.writeFileSync(`./output/${id}/1.json`, "x".repeat(2000)) }
            noteOutputPartWritten(id, 1, 2000, cfg)
            assert.strictEqual(cfg.outputOverLimitWarned, true)
            process.dmm = { feedback: { [id]: 1 } }
            await waitForFeedback(id, 1, cfg)
            assert.strictEqual(cfg.outputBytesStored, 2)
            assert.strictEqual(fs.readFileSync(`./output/${id}/1.json`, "utf8"), "[]")
        })
    })
})
