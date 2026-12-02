/* The TSV and SDMX-CSV fixtures of tests/integration/sdmxTabular.test.js: the same observations as the SDMX-ML fixture
 * orion/data/<code>.xml.gz (the first 1000 of the dataset), in the two text formats of Eurostat.
 *
 *   node tests/fixtures/eurostat/build-tabular-fixtures.js <code> <file.tsv> <file.csv>
 *   e.g. bd_hgnace_r estat_bd_hgnace_r.tsv estat_bd_hgnace_r_en.csv
 *        (https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/data/bd_hgnace_r?format=TSV and ?format=SDMX-CSV)
 *
 * Downloaded from Eurostat whole, with the same data as the XML fixture (same LAST UPDATE): the lines are kept as they
 * are, only those of the observations of the XML fixture. TSV: the lines of their series, the cells of the periods
 * that are not in the XML fixture blanked to ":" (the last series of the fixture is cut halfway).
 * Writes orion/tsv/<code>.tsv.gz and orion/csv/<code>.csv.gz; fails if an observation of the XML is missing.
 */
const fs = require("fs")
const path = require("path")
const zlib = require("zlib")

const [code, tsvFile, csvFile] = process.argv.slice(2)
if (!code || !tsvFile || !csvFile) {
    console.error("usage: node build-tabular-fixtures.js <code> <file.tsv> <file.csv>")
    process.exit(2)
}
const ORION = path.join(__dirname, "orion")
const xml = zlib.gunzipSync(fs.readFileSync(path.join(ORION, "data", code + ".xml.gz"))).toString("utf8")
const attrs = text => Object.fromEntries([...text.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]]))

// the observations of the XML: series key (dimensions by name) -> periods
const wanted = new Map()
let total = 0
for (const [, seriesAttrs, body] of xml.matchAll(/<Series ([^>]*)>([\s\S]*?)<\/Series>/g)) {
    const series = Object.fromEntries(Object.entries(attrs(seriesAttrs)).map(([k, v]) => [k.toLowerCase(), v]))
    for (const [, obsAttrs] of body.matchAll(/<Obs ([^>]*)\/>/g)) {
        const key = JSON.stringify(Object.keys(series).sort().map(k => series[k]))
        if (!wanted.has(key)) wanted.set(key, new Set())
        wanted.get(key).add(attrs(obsAttrs).TIME_PERIOD)
        total++
    }
}
const keyOf = (names, codes) => JSON.stringify(names.map((n, i) => [n, codes[i]]).sort((a, b) => a[0] < b[0] ? -1 : 1).map(p => p[1]))

// TSV
const tsvLines = fs.readFileSync(tsvFile, "utf8").split("\n")
const header = tsvLines[0].replace(/\r$/, "")
const dims = header.split("\t")[0].split("\\")[0].split(",").map(d => d.toLowerCase())
const periods = header.split("\t").slice(1).map(p => p.trim())
const tsvOut = [header]
let tsvObs = 0
for (const line of tsvLines.slice(1)) {
    const cells = line.replace(/\r$/, "").split("\t")
    const kept = wanted.get(keyOf(dims, cells[0].split(",")))
    if (!kept) continue
    tsvOut.push([cells[0], ...cells.slice(1).map((cell, i) => {
        if (kept.has(periods[i]) && cell.trim() !== ":") { tsvObs++; return cell }
        return kept.has(periods[i]) ? cell : ": "
    })].join("\t"))
}

// SDMX-CSV
const csvLines = fs.readFileSync(csvFile, "utf8").split("\n")
const csvHeader = csvLines[0].replace(/\r$/, "").split(",")
const csvDims = csvHeader.slice(csvHeader.indexOf("LAST UPDATE") + 1, csvHeader.indexOf("TIME_PERIOD")).map(d => d.toLowerCase())
const at = csvHeader.indexOf("TIME_PERIOD"), first = csvHeader.indexOf("LAST UPDATE") + 1
const csvOut = [csvLines[0].replace(/\r$/, "")]
for (const line of csvLines.slice(1)) {
    const fields = line.replace(/\r$/, "").split(",")
    if (wanted.get(keyOf(csvDims, fields.slice(first, at)))?.has(fields[at])) csvOut.push(fields.join(","))
}

console.log({ code, xmlObservations: total, csvObservations: csvOut.length - 1, tsvSeries: tsvOut.length - 1, tsvCellsWithValue: tsvObs })
if (csvOut.length - 1 !== total)
    throw new Error(`the SDMX-CSV has ${csvOut.length - 1} of the ${total} observations of the XML: not the same data`)
for (const [dir, ext, lines] of [["tsv", "tsv", tsvOut], ["csv", "csv", csvOut]]) {
    fs.mkdirSync(path.join(ORION, dir), { recursive: true })
    fs.writeFileSync(path.join(ORION, dir, `${code}.${ext}.gz`), zlib.gzipSync(lines.join("\n") + "\n"))
}
