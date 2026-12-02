/* Builds tests/fixtures/eurostat/orion/: the Eurostat SDMX datasets that Orion points to (DistributionDCAT-AP entities
 * put there by Idra), each one cut to its first observations, for a mock of the Eurostat API in the integration tests.
 *
 *   node tests/fixtures/eurostat/fetch-orion-datasets.js --distributions <entities.json> [--limit 1000] [--cache cachedData] [--only a,b]
 *
 * Run from backend/ on a machine that reaches ec.europa.eu. No dependencies (https, zlib).
 *  --distributions  the Orion entities: an array, or { data: [...] } (a notification), as GET /ngsi-ld/v1/entities
 *                   returns them. Default: the fixture of the Source-Connector
 *                   (Source-Connector/test/fixtures/orion-eurostat/orion-sdmx-distributions.json), searched walking up
 *                   from this script: query-engine-suite next to this repository, nested, or containing it
 *  --limit          observations kept per dataset (default 1000): the download stops there
 *  --cache          a folder of downloads named as the mapper's cachedData (used before the network)
 *  --only           only these datasets (codes, comma separated)
 *  --out            output folder (default tests/fixtures/eurostat/orion)
 *  --async-timeout  minutes to wait for a dataset Eurostat extracts asynchronously (default 20)
 *  --base           another base url for the Eurostat API (a mirror, or a local mock to check this script)
 *
 * Only the entities with format XML are considered, as the Source-Connector does: /data/<code> are datasets,
 * /dataflow/ESTAT/<code> the metadata distributions. For each dataset it writes:
 *  - data/<code>.xml.gz       the dataset as Eurostat sends it, cut after <limit> observations (the open elements
 *                             closed, so it stays valid XML);
 *  - dataflow/<code>.xml.gz   /dataflow/ESTAT/<code>/1.0?detail=referencepartial&references=descendants without the
 *                             codelists and concepts (the mapper reads only the DataStructure); the mock serves it also
 *                             at the url of the metadata distribution (the tests list those urls themselves);
 *  - codelist/<ID>_<version>.tsv  the codelists of the dimensions, only the codes used by the kept observations;
 *  - manifest.json            what was written, and from which url.
 */
const fs = require("fs")
const path = require("path")
const https = require("https")
const http = require("http")
const zlib = require("zlib")

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, arg, i, all) => {
    if (arg.startsWith("--")) pairs.push([arg.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true])
    return pairs
}, []))
const LIMIT = Number(args.limit || 1000)
const OUT = args.out && args.out !== true ? path.resolve(args.out) : path.join(__dirname, "orion")
const FIXTURE = path.join("Source-Connector", "test", "fixtures", "orion-eurostat", "orion-sdmx-distributions.json")

// the fixture of the Source-Connector: walking up from this script, at each level
// <level>/query-engine-suite[/query-engine-suite]/Source-Connector/... (repositories side by side, as in claude-sandbox;
// the suite nested in a folder of the same name, as on F:) or <level>/Source-Connector/... (this repository inside the suite)
function defaultDistributions() {
    for (let dir = __dirname; ; dir = path.dirname(dir)) {
        for (const base of [dir, path.join(dir, "query-engine-suite"), path.join(dir, "query-engine-suite", "query-engine-suite")]) {
            const candidate = path.join(base, FIXTURE)
            if (fs.existsSync(candidate))
                return candidate
        }
        if (path.dirname(dir) === dir)
            throw new Error("Source-Connector fixture not found (" + FIXTURE + "): pass --distributions <file.json>")
    }
}
const EUROSTAT = "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1"
const BASE = args.base && args.base !== true ? String(args.base).replace(/\/+$/, "") : EUROSTAT
const rebase = url => url.replace(EUROSTAT, BASE)

const cleanForCache = url => url.replace(/\//g, "_slash_").replace(/:/g, "_colon_").replace(/\?/g, "_question_").replace(/&/g, "_amp_").replace(/=/g, "_eq_")
const valueOf = attr => attr && typeof attr === "object" && "value" in attr ? attr.value : attr

function fromCache(url) {
    if (!args.cache) return null
    const file = path.join(args.cache, cleanForCache(url))
    return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null
}

// GET, gunzip when needed, text chunks to onText(text) until it returns true (enough): the request is then dropped
function stream(url, onText) {
    return new Promise((resolve, reject) => {
        const client = url.startsWith("https") ? https : http
        const req = client.get(url, { headers: { "User-Agent": "dmm-test-fixtures", "Accept-Encoding": "gzip" } }, res => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.resume()
                return stream(new URL(res.headers.location, url).toString(), onText).then(resolve, reject)
            }
            if (res.statusCode != 200) {
                res.resume()
                return reject(new Error(`HTTP ${res.statusCode} ${url}`))
            }
            let first = true, body = res, done = false
            const finish = () => { if (!done) { done = true; req.destroy(); resolve() } }
            res.once("data", chunk => {
                // Eurostat answers compressed=true with a gzip file whatever the Content-Encoding says: sniff it
                const gzip = chunk[0] === 0x1f && chunk[1] === 0x8b
                body = gzip ? zlib.createGunzip() : new (require("stream").PassThrough)()
                body.setEncoding("utf8")
                body.on("data", text => { if (!done && onText(text)) finish() })
                body.on("end", finish)
                body.on("error", error => { if (!done) { done = true; reject(error) } })
                body.write(chunk)
                res.pipe(body)
                first = false
            })
            res.on("error", error => { if (!done) reject(error) })
        })
        req.on("error", error => { if (!/aborted|socket hang up/.test(error.message)) reject(error) })
        req.setTimeout(120000, () => req.destroy(new Error("timeout " + url)))
    })
}

async function fetchText(url) {
    const cached = fromCache(url)
    if (cached !== null) return cached
    let text = ""
    await stream(url, chunk => { text += chunk; return false })
    return text
}

/* Keeps the first `limit` observations: a tag scanner with a stack of the open elements. When the limit is reached
 * the text is cut there and the open elements are closed. Works for StructureSpecific (<Obs .../>) and GenericData
 * (<g:Obs>...</g:Obs>). Returns { xml, observations } once enough text was seen, or null to ask for more. */
function cutter(limit) {
    let text = "", scanned = 0, observations = 0
    const stack = []
    const local = name => name.includes(":") ? name.split(":")[1] : name
    const tag = /<(\/?)([A-Za-z_][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g
    return {
        push(chunk, final) {
            text += chunk
            tag.lastIndex = scanned
            let m
            while ((m = tag.exec(text))) {
                const [, closing, name, , selfClosing] = m
                if (closing) {
                    stack.pop()
                    if (local(name) === "Obs") observations++
                } else if (selfClosing) {
                    if (local(name) === "Obs") observations++
                } else
                    stack.push(name)
                scanned = tag.lastIndex
                if (observations >= limit)
                    return { xml: text.slice(0, scanned) + stack.slice().reverse().map(n => `</${n}>`).join(""), observations }
            }
            if (final)
                return { xml: text, observations }
            return null
        }
    }
}

async function cutDownload(url) {
    const cut = cutter(LIMIT)
    let result
    await stream(url, chunk => (result = cut.push(chunk, false)) !== null)
    return result || cut.push("", true)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const soapFault = xml => xml.match(/<faultstring>([\s\S]*?)<\/faultstring>/)?.[1]

/* Eurostat may answer a data query asynchronously (fair-use limits, extractions not ready): instead of the data, a SOAP
 * envelope <syncResponse><queued><id>..</id><status>SUBMITTED</status></queued>. Then
 * <api>/1.0/async/status/<id> until AVAILABLE, and the data from <api>/1.0/async/data/<id>
 * (https://ec.europa.eu/eurostat/web/user-guides/data-browser/api-data-access/api-detailed-guidelines/asynchronous-api).
 * Errors come as a SOAP Fault (NO_RESULTS, EXTRACTION_TOO_BIG...). --async-timeout: minutes to wait (default 20). */
async function fetchAsync(id) {
    const asyncBase = BASE.replace(/\/sdmx\/2\.1$/, "/1.0/async")
    const deadline = Date.now() + Number(args["async-timeout"] || 20) * 60000
    process.stdout.write(`queued by Eurostat (${id}), waiting `)
    while (true) {
        const status = (await fetchText(`${asyncBase}/status/${id}`)).match(/<(?:\w+:)?status>\s*([A-Z_]+)\s*</)?.[1]
        if (status === "AVAILABLE")
            break
        if (["EXPIRED", "UNKNOWN_REQUEST", "ERROR"].includes(status))
            throw new Error(`asynchronous extraction ${id}: ${status}`)
        if (Date.now() > deadline)
            throw new Error(`asynchronous extraction ${id} not ready in time (last status ${status})`)
        process.stdout.write(".")
        await sleep(10000)
    }
    process.stdout.write(" ")
    return cutDownload(`${asyncBase}/data/${id}`)
}

async function fetchDataset(url) {
    const cut = cutter(LIMIT)
    const cached = fromCache(url) ?? fromCache(url.split("?")[0])
    if (cached !== null)
        return { ...cut.push(cached, true), source: fromCache(url) !== null ? "cache" : "cache (" + url.split("?")[0] + ")" }
    let result = await cutDownload(url), source = "eurostat"
    const queued = result.observations === 0 && result.xml.match(/<queued>[\s\S]*?<id>([^<]+)<\/id>/)?.[1]
    if (queued) {
        result = await fetchAsync(queued)
        source = "eurostat, asynchronous"
    }
    if (soapFault(result.xml))
        throw new Error("Eurostat: " + soapFault(result.xml))
    if (!result.observations)
        throw new Error("no observations in the answer: " + result.xml.slice(0, 200).replace(/\s+/g, " "))
    return { ...result, source }
}

function codelistRefs(structure) {
    const dimensionList = structure.match(/<s:DimensionList[\s\S]*?<\/s:DimensionList>/)?.[0] || ""
    return [...dimensionList.matchAll(/<Ref ([^>]*class="Codelist"[^>]*)\/?>/g)].map(m => Object.fromEntries([...m[1].matchAll(/(\w+)="([^"]*)"/g)].map(a => [a[1], a[2]])))
        .filter((ref, i, all) => all.findIndex(other => other.id === ref.id && other.version === ref.version) === i)
}

const usedCodes = xml => new Set([...xml.matchAll(/="([^"]*)"/g)].map(m => m[1]))

async function main() {
    const file = args.distributions && args.distributions !== true ? path.resolve(args.distributions) : defaultDistributions()
    let entities = JSON.parse(fs.readFileSync(file, "utf8"))
    entities = Array.isArray(entities) ? entities : entities.data || entities.value || []
    const only = args.only ? new Set(String(args.only).split(",").map(code => code.trim().toLowerCase())) : null
    const xml = entities.filter(entity => String(valueOf(entity.format) || "").toLowerCase() === "xml")
    const codeOf = url => (url.match(/\/(?:data|dataflow\/ESTAT)\/([^/?]+)/) || [])[1]?.toLowerCase()
    const datasets = new Map(), metadata = new Map()
    for (const entity of xml) {
        const url = valueOf(entity.downloadURL) || valueOf(entity.accessUrl)
        const code = url && codeOf(url)
        if (!code || (only && !only.has(code))) continue
        const target = url.includes("/dataflow/") ? metadata : datasets
        if (!target.has(code)) target.set(code, { url, ids: [] })
        target.get(code).ids.push(entity.id)
    }
    for (const dir of ["data", "dataflow", "codelist"])
        fs.mkdirSync(path.join(OUT, dir), { recursive: true })
    const manifestFile = path.join(OUT, "manifest.json")
    const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, "utf8")) : { datasets: {} }
    manifest.limit = LIMIT
    manifest.distributions = path.basename(file)
    const codelists = new Map() // "ID_version" -> Set of codes, merged with what is already on disk

    for (const [code, { url, ids }] of datasets) {
        process.stdout.write(`${code} ... `)
        try {
            const data = await fetchDataset(rebase(url))
            const structureUrl = `${BASE}/dataflow/ESTAT/${code}/1.0?detail=referencepartial&references=descendants`
            const structure = await fetchText(structureUrl)
            fs.writeFileSync(path.join(OUT, "data", code + ".xml.gz"), zlib.gzipSync(data.xml))
            fs.writeFileSync(path.join(OUT, "dataflow", code + ".xml.gz"),
                zlib.gzipSync(structure.replace(/<s:Codelists>[\s\S]*?<\/s:Codelists>/, "").replace(/<s:Concepts>[\s\S]*?<\/s:Concepts>/, "")))
            const codes = usedCodes(data.xml)
            const refs = codelistRefs(structure)
            for (const ref of refs) {
                const key = `${ref.id}_${ref.version}`
                if (!codelists.has(key)) {
                    const tsv = await fetchText(`${BASE}/codelist/${ref.agencyID || "ESTAT"}/${ref.id}/${ref.version}?format=TSV`)
                    codelists.set(key, { lines: tsv.split(/\r?\n/).filter(Boolean), used: new Set() })
                }
                for (const c of codes) codelists.get(key).used.add(c)
            }
            const survey = (data.xml.match(/<(?:\w+:)?DataSetID>([^<]+)</) || data.xml.match(/StructureUsage>\s*<Ref [^>]*id="([^"]+)"/) || [])[1] || code.toUpperCase()
            manifest.datasets[code] = {
                survey,
                downloadURL: url,
                distributions: ids,
                format: data.xml.slice(0, 600).includes("StructureSpecificData") ? "structurespecific" : "generic",
                observations: data.observations,
                codelists: refs.map(ref => `${ref.id}_${ref.version}`),
                source: data.source,
                fetchedAt: new Date().toISOString()
            }
            console.log(`${data.observations} observations (${data.source})`)
        } catch (error) {
            console.log("FAILED: " + error.message)
        }
    }
    for (const [key, { lines, used }] of codelists) {
        const target = path.join(OUT, "codelist", key + ".tsv")
        const kept = new Set(fs.existsSync(target) ? fs.readFileSync(target, "utf8").split("\n").filter(Boolean) : [])
        for (const line of lines)
            if (used.has(line.split("\t")[0])) kept.add(line)
        fs.writeFileSync(target, [...kept].join("\n") + "\n")
    }
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + "\n")
    console.log(`${Object.keys(manifest.datasets).length} datasets in ${path.relative(process.cwd(), manifestFile)}`)
}

main().catch(error => { console.error(error); process.exit(1) })
