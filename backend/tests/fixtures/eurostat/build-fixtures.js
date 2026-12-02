/* Rebuilds the small Eurostat fixtures used by tests/integration from the real downloads kept in cachedData/ and
 * assets/ (not in git: large). Run from backend/:  node tests/fixtures/eurostat/build-fixtures.js
 * The fixtures are a slice of NAMA_10R_3GDP (GDP by NUTS region) as Orion / Idra point to it:
 *  - nama_10r_3gdp.structured.xml.gz: ?format=sdmx_2.1_structured&compressed=true, StructureSpecific + gzip, the
 *    format of every Eurostat distribution in Orion;
 *  - nama_10r_3gdp.generic.xml: the same series as GenericData, plain;
 *  - dataflow_nama_10r_3gdp.xml: /dataflow/ESTAT/nama_10r_3gdp/1.0?detail=referencepartial&references=descendants
 *    without the codelists and concepts (the mapper reads only the DataStructure);
 *  - codelist_<ID>_<version>.tsv: /codelist/ESTAT/<ID>/<version>?format=TSV, restricted to the codes used.
 */
const fs = require("fs")
const path = require("path")
const zlib = require("zlib")

const OUT = __dirname
const CACHE = "./cachedData/"
const cached = needle => CACHE + fs.readdirSync(CACHE).find(name => name.includes(needle))
// countries, NUTS 1 / 2 / 3, and aggregates that are not NUTS codes
const GEOS = ["AL", "IT", "ITC", "ITC1", "ITC11", "ITI4", "ITI43", "DE", "DE1", "DE11", "DE111", "EU27_2020", "EA20"]

// StructureSpecific: <Series geo=".." unit=".." freq="..">...</Series>
const structured = fs.readFileSync(cached("data_slash_nama_10r_3gdp_question_format_eq_sdmx_2.1_structured"), "utf8")
const ssStart = structured.indexOf("<Series ")
const ssEnd = structured.lastIndexOf("</Series>") + "</Series>".length
const ssSeries = structured.slice(ssStart, ssEnd).match(/<Series [^>]*>[\s\S]*?<\/Series>/g)
const geoOf = series => (series.match(/geo="([^"]+)"/) || series.match(/id="geo" value="([^"]+)"/))[1]
const keptSs = ssSeries.filter(series => GEOS.includes(geoOf(series)))
const ssXml = structured.slice(0, ssStart) + keptSs.join("") + structured.slice(ssEnd)
fs.writeFileSync(path.join(OUT, "nama_10r_3gdp.structured.xml.gz"), zlib.gzipSync(ssXml))

// GenericData: <g:Series><g:SeriesKey><g:Value id="geo" value=".."/>...</g:Series>
const generic = fs.readFileSync("./assets/estat_nama_10r_3gdp.xml", "utf8")
const gStart = generic.indexOf("<g:Series>")
const gEnd = generic.lastIndexOf("</g:Series>") + "</g:Series>".length
const gSeries = generic.slice(gStart, gEnd).match(/<g:Series>[\s\S]*?<\/g:Series>/g)
const keptG = gSeries.filter(series => GEOS.includes(geoOf(series)))
fs.writeFileSync(path.join(OUT, "nama_10r_3gdp.generic.xml"), generic.slice(0, gStart) + keptG.join("") + generic.slice(gEnd))

// structure without codelists and concepts
const dataflow = fs.readFileSync(cached("dataflow_slash_ESTAT_slash_nama_10r_3gdp_slash_1.0"), "utf8")
fs.writeFileSync(path.join(OUT, "dataflow_nama_10r_3gdp.xml"),
    dataflow.replace(/<s:Codelists>[\s\S]*?<\/s:Codelists>/, "").replace(/<s:Concepts>[\s\S]*?<\/s:Concepts>/, ""))

// codelists: only the codes appearing in the slices
const used = { GEO: new Set(), UNIT: new Set(), FREQ: new Set() }
for (const series of [...keptSs, ...keptG])
    for (const [id, set] of Object.entries(used)) {
        const m = series.match(new RegExp(`${id.toLowerCase()}="([^"]+)"`)) || series.match(new RegExp(`id="${id.toLowerCase()}" value="([^"]+)"`))
        if (m) set.add(m[1])
    }
for (const [id, version] of [["GEO", "27.0"], ["UNIT", "70.0"], ["FREQ", "3.9"]]) {
    const lines = fs.readFileSync(cached(`codelist_slash_ESTAT_slash_${id}_slash_${version}`), "utf8").split(/\r?\n/)
    fs.writeFileSync(path.join(OUT, `codelist_${id}_${version}.tsv`), lines.filter(line => used[id].has(line.split("\t")[0])).join("\n") + "\n")
}

const obs = text => (text.match(/<(g:)?Obs[ >]/g) || []).length
console.log({ structuredSeries: keptSs.length, structuredObs: obs(keptSs.join("")), genericSeries: keptG.length, genericObs: obs(keptG.join("")), used: Object.fromEntries(Object.entries(used).map(([k, v]) => [k, [...v]])) })
