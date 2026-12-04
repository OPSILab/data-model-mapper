/* Integration test harness: a dedicated MongoDB database, the real mapper in a child process, a local "Eurostat".
 *
 * MongoDB: DMM_TEST_MONGO, or config.mongo with "_integration_test" appended to the database name. The database
 * is dropped at start: a name not ending with "test" is refused.
 */
const path = require("path")
const fs = require("fs")
const os = require("os")
const net = require("net")
const http = require("http")
const zlib = require("zlib")
const { spawn } = require("child_process")
const mongoose = require("mongoose")
const axios = require("axios")
const config = require("../../../config")

const FIXTURES = path.resolve(__dirname, "../../fixtures/eurostat")
const BACKEND = path.resolve(__dirname, "../../..")

function testMongoUrl(suffix = "_integration_test") {
    if (process.env.DMM_TEST_MONGO)
        return process.env.DMM_TEST_MONGO
    const url = new URL(config.mongo)
    url.pathname = "/" + (url.pathname.replace("/", "") || "DataModelMapper") + suffix
    return url.toString()
}

async function connectTestDb(url = testMongoUrl()) {
    const dbName = new URL(url).pathname.replace("/", "")
    if (!/test$/i.test(dbName))
        throw new Error(`Refusing to run on database "${dbName}": its name must end with "test"`)
    if (mongoose.connection.readyState !== 1)
        await mongoose.connect(url)
    await mongoose.connection.db.dropDatabase()
    return url
}

const freePort = () => new Promise((resolve, reject) => {
    const server = net.createServer()
    server.listen(0, "127.0.0.1", () => {
        const { port } = server.address()
        server.close(() => resolve(port))
    })
    server.on("error", reject)
})

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/* The real mapper. configPatch is merged into config.js (see dmmServer.js); the defaults make it a test mapper:
 * no auth, no writers, no cache, small parts. Returns { url, api, workDir, stop, log }.
 */
async function startDmm(mongoUrl, configPatch = {}) {
    const port = await freePort()
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "dmm-it-"))
    const base = {
        mongo: mongoUrl,
        httpPort: port,
        authConfig: { disableAuth: true },
        writers: [],
        // as in the local configurations: with the external validator the JSON Schema 2020-12 of the GUI's data
        // models is refused ("no schema with key or ref")
        disableAjv: true,
        forceInitAfterMapping: false,
        manualCheckMaximumSpaceOverflow: true,
        mongoMaxStorageMB: 1e6,
        fileMaxStorageMB: 1e6,
        enableSessions: true,
        sessionLocation: { filesystem: true, mongo: false },
        batch: 500,
        newSdmxDecode: true,
        mappingMode: "light",
        mappingReport: true,
        debug: { sdmxCache: false, cacheDownloadedData: false, writeParsedSdmx: false, writeParsedXml: false, writeParsedjsonStat: false },
        // asynchronous answers of Eurostat: polled fast in the tests
        decodeOptions: { sdmxTryEurostatFlow: true, eurostatAsync: { pollIntervalMs: 200, timeoutMs: 5000 } }
    }
    const log = []
    const child = spawn(process.execPath, [path.join(__dirname, "dmmServer.js"), workDir], {
        cwd: BACKEND,
        env: { ...process.env, DMM_TEST_CONFIG: JSON.stringify(merge(base, configPatch)) },
        stdio: ["ignore", "pipe", "pipe"]
    })
    const keep = chunk => { log.push(chunk.toString()); if (log.length > 2000) log.shift() }
    child.stdout.on("data", keep)
    child.stderr.on("data", keep)
    let exited = null
    child.on("exit", code => { exited = code })
    const url = `http://127.0.0.1:${port}`
    const deadline = Date.now() + 120000
    while (true) {
        if (exited !== null)
            throw new Error(`The mapper exited with ${exited} while starting:\n` + log.join("").slice(-3000))
        try {
            const res = await axios.get(url + "/api/sessions", { validateStatus: () => true, timeout: 2000 })
            // 401: the login enabled (configPatch.authConfig), the server is up all the same
            if (res.status == 200 || res.status == 401) break
        } catch { }
        if (Date.now() > deadline)
            throw new Error("The mapper did not start in 120 s:\n" + log.join("").slice(-3000))
        await sleep(300)
    }
    return {
        url,
        api: url + "/api",
        workDir,
        log: () => log.join(""),
        async stop() {
            if (exited === null) {
                child.kill()
                await new Promise(resolve => child.once("exit", resolve))
            }
            fs.rmSync(workDir, { recursive: true, force: true })
        }
    }
}

function merge(target, patch) {
    for (const [key, value] of Object.entries(patch))
        if (value && typeof value === "object" && !Array.isArray(value) && target[key] && typeof target[key] === "object" && !Array.isArray(target[key]))
            merge(target[key], value)
        else
            target[key] = value
    return target
}

/* A local Eurostat dissemination API (SDMX 2.1) serving the fixtures, as the URLs of the Orion distributions:
 *   <base>/data/nama_10r_3gdp?format=sdmx_2.1_structured&compressed=true   StructureSpecific, gzip
 *   <base>/data/nama_10r_3gdp                                              GenericData, plain
 *   <base>/dataflow/ESTAT/nama_10r_3gdp/1.0?detail=referencepartial&references=descendants
 *   <base>/codelist/ESTAT/<ID>/<version>?format=TSV
 * Anything else is a 404. `requests` records every path asked; `datasets` can add or replace datasets
 * (name -> { structured, generic }) for a test.
 * Asynchronous answers of Eurostat (helpers set per test): asyncDatasets[code] = { processing: n, final: "AVAILABLE" |
 * "EXPIRED" | "ERROR" | null (never ready) } answers /data/<code> with the "queued" SOAP envelope (key async-<code>),
 * /1.0/async/status/<key> PROCESSING n times then `final`, /1.0/async/data/<key> the dataset (gzip);
 * faults[code] = "<faultstring>" answers /data/<code> with a SOAP Fault.
 * With { fixtures: "orion" } it serves instead tests/fixtures/eurostat/orion (fetch-orion-datasets.js): every SDMX
 * dataset Orion points to, cut to its first observations, at the same paths as the real API, including the
 * metadata distributions (/dataflow/ESTAT/<code>?...&compressed=true), and with format=TSV / format=SDMX-CSV the
 * text tables of orion/tsv, orion/csv (build-tabular-fixtures.js; gzip with compressed=true, as Eurostat).
 */
const ORION_FIXTURES = path.join(FIXTURES, "orion")
const orionManifest = () => fs.existsSync(path.join(ORION_FIXTURES, "manifest.json"))
    ? JSON.parse(fs.readFileSync(path.join(ORION_FIXTURES, "manifest.json"), "utf8"))
    : { datasets: {} }

async function startEurostat({ fixtures = "default" } = {}) {
    const port = await freePort()
    const prefix = "/eurostat/api/dissemination/sdmx/2.1"
    const requests = []
    const datasets = {
        nama_10r_3gdp: {
            structured: fs.readFileSync(path.join(FIXTURES, "nama_10r_3gdp.structured.xml.gz")),
            generic: fs.readFileSync(path.join(FIXTURES, "nama_10r_3gdp.generic.xml"))
        }
    }
    const asyncDatasets = {}, faults = {}, polls = {}
    const asyncPrefix = "/eurostat/api/dissemination/1.0/async/"
    const datasetGz = code => fixtures === "orion"
        ? fs.readFileSync(path.join(ORION_FIXTURES, "data", code + ".xml.gz"))
        : datasets[code].structured
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, "http://localhost")
        requests.push(url.pathname + url.search)
        const send = (status, body, type) => { res.writeHead(status, { "Content-Type": type }); res.end(body) }
        if (url.pathname.startsWith(asyncPrefix)) {
            const [kind, key] = url.pathname.slice(asyncPrefix.length).split("/")
            const code = key.replace(/^async-/, ""), plan = asyncDatasets[code]
            if (!plan)
                return send(200, soapFault(100, "UNKNOWN_REQUEST: Unknown request."), "application/xml")
            if (kind === "status") {
                polls[code] = (polls[code] || 0) + 1
                const status = polls[code] <= (plan.processing || 0) || plan.final == null ? "PROCESSING" : plan.final
                return send(200, asyncStatus(key, status), "application/xml")
            }
            if (kind === "data")
                return send(200, datasetGz(code), "application/octet-stream")
        }
        if (!url.pathname.startsWith(prefix))
            return send(404, "not found", "text/plain")
        const dataCode = url.pathname.slice(prefix.length).split("/").filter(Boolean)
        if (dataCode[0] === "data" && faults[dataCode[1]])
            return send(200, soapFault(100, faults[dataCode[1]]), "application/xml")
        if (dataCode[0] === "data" && asyncDatasets[dataCode[1]])
            return send(200, zlib.gzipSync(queuedEnvelope("async-" + dataCode[1])), "application/octet-stream")
        const rest = url.pathname.slice(prefix.length).split("/").filter(Boolean)
        const compressed = url.searchParams.get("compressed") === "true"
        // a gzip file as Eurostat sends it with compressed=true, the XML itself otherwise
        const sendGz = (file, type) => {
            const gz = fs.readFileSync(file)
            return compressed ? send(200, gz, "application/octet-stream") : send(200, zlib.gunzipSync(gz), type)
        }
        if (fixtures === "orion") {
            const code = rest[0] === "data" ? rest[1] : rest[0] === "dataflow" ? rest[2] : null
            // format=TSV / format=SDMX-CSV: orion/tsv, orion/csv (build-tabular-fixtures.js), 404 when not there
            const tabular = { "TSV": ["tsv", "text/tab-separated-values"], "SDMX-CSV": ["csv", "text/csv"] }[(url.searchParams.get("format") || "").toUpperCase()]
            if (rest[0] === "data" && tabular) {
                const file = path.join(ORION_FIXTURES, tabular[0], `${code}.${tabular[0]}.gz`)
                return fs.existsSync(file) ? sendGz(file, tabular[1]) : send(404, "not found", "text/plain")
            }
            if (rest[0] === "data" && fs.existsSync(path.join(ORION_FIXTURES, "data", code + ".xml.gz")))
                return sendGz(path.join(ORION_FIXTURES, "data", code + ".xml.gz"), "application/xml")
            if (rest[0] === "dataflow" && fs.existsSync(path.join(ORION_FIXTURES, "dataflow", code + ".xml.gz")))
                return sendGz(path.join(ORION_FIXTURES, "dataflow", code + ".xml.gz"), "application/xml")
            if (rest[0] === "codelist" && fs.existsSync(path.join(ORION_FIXTURES, "codelist", `${rest[2]}_${rest[3]}.tsv`)))
                return send(200, fs.readFileSync(path.join(ORION_FIXTURES, "codelist", `${rest[2]}_${rest[3]}.tsv`)), "text/tab-separated-values")
            return send(404, "not found", "text/plain")
        }
        if (rest[0] === "data" && datasets[rest[1]]) {
            const dataset = datasets[rest[1]]
            if (url.searchParams.get("compressed") === "true")
                return send(200, dataset.structured, "application/octet-stream")
            return send(200, dataset.generic, "application/xml")
        }
        if (rest[0] === "dataflow" && rest[2] === "nama_10r_3gdp")
            return send(200, fs.readFileSync(path.join(FIXTURES, "dataflow_nama_10r_3gdp.xml")), "application/xml")
        if (rest[0] === "codelist") {
            const file = path.join(FIXTURES, `codelist_${rest[2]}_${rest[3]}.tsv`)
            if (fs.existsSync(file))
                return send(200, fs.readFileSync(file), "text/tab-separated-values")
        }
        send(404, "not found", "text/plain")
    })
    await new Promise(resolve => server.listen(port, "127.0.0.1", resolve))
    const base = `http://127.0.0.1:${port}${prefix}`
    return {
        base,
        requests,
        datasets,
        asyncDatasets,
        faults,
        polls,
        // the downloadURL of an Orion distribution (StructureSpecific, compressed)
        orionUrl: name => `${base}/data/${name}?format=sdmx_2.1_structured&compressed=true`,
        // a url of Eurostat (as in Orion / the manifest) on this mock
        local: url => url.replace("https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1", base),
        genericUrl: name => `${base}/data/${name}`,
        stop: () => new Promise(resolve => server.close(resolve)),
        gzip: text => zlib.gzipSync(text)
    }
}

// the answers of the asynchronous API of Eurostat, as documented
// (https://ec.europa.eu/eurostat/web/user-guides/data-browser/api-data-access/api-detailed-guidelines/asynchronous-api)
const queuedEnvelope = key => `<?xml version="1.0" encoding="UTF-8" ?>\n<env:Envelope xmlns:env="http://schemas.xmlsoap.org/soap/envelope/"><env:Header/><env:Body><ns0:syncResponse xmlns:ns0="http://estat.ec.europa.eu/disschain/soap/extraction"><processingTime>78</processingTime><queued><id>${key}</id><status>SUBMITTED</status></queued></ns0:syncResponse></env:Body></env:Envelope>`
const asyncStatus = (key, status) => `<env:Envelope xmlns:env="http://schemas.xmlsoap.org/soap/envelope/"><env:Header /><env:Body><ns0:asyncResponse xmlns:ns0="http://estat.ec.europa.eu/disschain/soap/asynchronous" xmlns:ns1="http://estat.ec.europa.eu/disschain/asynchronous"><ns1:status><ns1:key>${key}</ns1:key><ns1:status>${status}</ns1:status></ns1:status></ns0:asyncResponse></env:Body></env:Envelope>`
const soapFault = (code, text) => `<S:Fault xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><faultcode>${code}</faultcode><faultstring>${text}</faultstring></S:Fault>`

module.exports = { testMongoUrl, connectTestDb, startDmm, startEurostat, orionManifest, sleep, FIXTURES, ORION_FIXTURES }
