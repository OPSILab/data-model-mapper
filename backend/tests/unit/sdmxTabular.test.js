/* src/utils/decoders/sdmxTabular.js: SDMX-CSV and TSV of Eurostat read as the rows of the SDMX-ML parsers.
 * No MongoDB, no server: npm run test:unit (or node --test tests/unit/sdmxTabular.test.js).
 */
const { describe, it } = require("node:test")
const assert = require("assert")
const fs = require("fs")
const path = require("path")
const zlib = require("zlib")
const { batches, readAll, detectFormat, datasetInfo } = require("../../src/utils/decoders/sdmxTabular")

const ORION = path.join(__dirname, "..", "fixtures", "eurostat", "orion")

// the lines of the samples of bd_hgnace_r (format=TSV, format=SDMX-CSV), with the cases of the flags
const TSV = [
    "freq,indic_sbs,nace_r2,geo\\TIME_PERIOD\t2020 \t2021 \t2022 \t2023 ",
    "A,EMP_BRTHR_PC,B-E,AT\t: \t0.28 \t0.33 p\t0.42 ",
    "A,EMP_BRTHR_PC,B-E,AT1\t: \t: @C\t0.36 \t: ",
    "A,EMP_BRTHR_PC,B-E,DE117\t: \t: \t1.5 be\t: b@C",
].join("\r\n") + "\r\n"
const CSV = [
    "DATAFLOW,LAST UPDATE,freq,indic_sbs,nace_r2,geo,TIME_PERIOD,OBS_VALUE,OBS_FLAG,CONF_STATUS",
    "ESTAT:BD_HGNACE_R(1.0),09/11/26 23:00:00,A,EMP_BRTHR_PC,B-E,AT,2021,0.28,,",
    "ESTAT:BD_HGNACE_R(1.0),09/11/26 23:00:00,A,EMP_BRTHR_PC,B-E,AT,2022,0.33,p,",
    "ESTAT:BD_HGNACE_R(1.0),09/11/26 23:00:00,A,EMP_BRTHR_PC,B-E,AT,2023,0.42,,",
    "ESTAT:BD_HGNACE_R(1.0),09/11/26 23:00:00,A,EMP_BRTHR_PC,B-E,AT1,2021,,,C",
    "ESTAT:BD_HGNACE_R(1.0),09/11/26 23:00:00,A,EMP_BRTHR_PC,B-E,AT1,2022,0.36,,",
    "ESTAT:BD_HGNACE_R(1.0),09/11/26 23:00:00,A,EMP_BRTHR_PC,B-E,DE117,2022,1.5,be,",
    "ESTAT:BD_HGNACE_R(1.0),09/11/26 23:00:00,A,EMP_BRTHR_PC,B-E,DE117,2023,,b,C",
].join("\n") + "\n"
const series = geo => ({ freq: "A", indic_sbs: "EMP_BRTHR_PC", nace_r2: "B-E", geo })
const EXPECTED = [
    { ...series("AT"), time_period: "2021", value: 0.28 },
    { ...series("AT"), time_period: "2022", value: 0.33, obs_flag: "p" },
    { ...series("AT"), time_period: "2023", value: 0.42 },
    { ...series("AT1"), time_period: "2021", conf_status: "C" },
    { ...series("AT1"), time_period: "2022", value: 0.36 },
    { ...series("DE117"), time_period: "2022", value: 1.5, obs_flag: "be" },
    { ...series("DE117"), time_period: "2023", obs_flag: "b", conf_status: "C" },
]

// a stream cut at every n bytes
function* pieces(text, n) {
    const buf = Buffer.from(text, "utf8")
    for (let i = 0; i < buf.length; i += n) yield buf.subarray(i, i + n)
}

describe("SDMX-CSV / TSV (decoders/sdmxTabular.js)", function () {
    it("TSV: one row per cell with a value or a flag; ':' no value, '@C' CONF_STATUS, the letters OBS_FLAG", async function () {
        const { rows, info, format } = await readAll(TSV)
        assert.strictEqual(format, "tsv")
        assert.deepStrictEqual(info, {})
        assert.deepStrictEqual(rows, EXPECTED)
    })

    it("SDMX-CSV: the same rows, DATAFLOW / LAST UPDATE not in the rows, source and survey from DATAFLOW", async function () {
        const { rows, info, format } = await readAll(CSV)
        assert.strictEqual(format, "csv")
        assert.deepStrictEqual(info, { source: "ESTAT", survey: "BD_HGNACE_R" })
        assert.deepStrictEqual(rows, EXPECTED)
    })

    it("SDMX-CSV 2.0 (STRUCTURE, STRUCTURE_ID, ACTION), quoted fields, BOM, semicolon", async function () {
        const csv2 = "﻿STRUCTURE;STRUCTURE_ID;ACTION;freq;geo;TIME_PERIOD;OBS_VALUE;OBS_FLAG\n" +
            'dataflow;ESTAT:X_Y(1.0);I;A;"IT";2020;"1;5";"p"\n'
        const { rows, info } = await readAll(csv2)
        assert.deepStrictEqual(info, { source: "ESTAT", survey: "X_Y" })
        assert.deepStrictEqual(rows, [{ freq: "A", geo: "IT", time_period: "2020", value: "1;5", obs_flag: "p" }])
    })

    it("the same rows whatever the chunks (a line or a multibyte character across two chunks)", async function () {
        const withLabel = CSV + "ESTAT:BD_HGNACE_R(1.0),x,A,EMP_BRTHR_PC,B-E,AÜ,2024,7,,\n"
        const whole = (await readAll(withLabel)).rows
        assert.strictEqual(whole.at(-1).geo, "AÜ")
        for (const n of [1, 3, 7, 64])
            assert.deepStrictEqual((await readAll(pieces(withLabel, n))).rows, whole, `chunks of ${n} bytes`)
        assert.deepStrictEqual((await readAll(pieces(TSV, 5))).rows, EXPECTED)
    })

    it("no newline at the end, empty lines", async function () {
        assert.deepStrictEqual((await readAll(CSV.trimEnd())).rows, EXPECTED)
        assert.deepStrictEqual((await readAll(CSV.replace("\n", "\n\n\n"))).rows, EXPECTED)
    })

    it("an XML, a JSON or a TSV declared as CSV: an error, not rows of garbage", async function () {
        await assert.rejects(readAll('<?xml version="1.0"?><m:StructureSpecificData/>\n'), /XML/)
        await assert.rejects(readAll('{"version":"2.0"}\n'), /JSON/)
        await assert.rejects(readAll(TSV, { format: "sdmx-csv" }), /TSV, not CSV/)
        await assert.rejects(readAll(CSV, { format: "tsv" }), /CSV, not TSV/)
        assert.strictEqual(detectFormat(TSV), "tsv")
        assert.strictEqual(detectFormat(CSV), "csv")
    })

    it("batches: one batch per chunk of text, rows of the whole lines only", async function () {
        let total = 0, count = 0
        for await (const batch of batches(pieces(CSV, 100))) { total += batch.rows.length; count++ }
        assert.strictEqual(total, EXPECTED.length)
        assert.ok(count > 1)
    })

    it("datasetInfo: source and survey of the file first, then of the URL", function () {
        const url = "https://ec.europa.eu/eurostat/api/dissemination/sdmx/2.1/data/bd_hgnace_r?format=TSV&compressed=true"
        assert.deepStrictEqual(datasetInfo({}, url, true, "T"), { source: "ESTAT", survey: "BD_HGNACE_R", timestamp: "T" })
        assert.deepStrictEqual(datasetInfo({}, url, false, "T"), { source: "ESTAT?", survey: "BD_HGNACE_R", timestamp: "T" })
        assert.deepStrictEqual(datasetInfo({ source: "OECD", survey: "X" }, url, true, "T"), { source: "OECD", survey: "X", timestamp: "T" })
    })

    it("the fixtures of bd_hgnace_r: TSV, SDMX-CSV and the SDMX-ML of the same extraction give the same observations", async function () {
        const tsv = (await readAll(zlib.gunzipSync(fs.readFileSync(path.join(ORION, "tsv", "bd_hgnace_r.tsv.gz"))))).rows
        const csv = (await readAll(zlib.gunzipSync(fs.readFileSync(path.join(ORION, "csv", "bd_hgnace_r.csv.gz"))))).rows
        assert.strictEqual(tsv.length, 1000)
        assert.deepStrictEqual(tsv, csv)
        // the XML has its own order of the dimensions: compared by name
        const xml = zlib.gunzipSync(fs.readFileSync(path.join(ORION, "data", "bd_hgnace_r.xml.gz"))).toString("utf8")
        const attrs = s => [...s.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2]])
        const fromXml = []
        for (const [, s, body] of xml.matchAll(/<Series ([^>]*)>([\s\S]*?)<\/Series>/g))
            for (const [, o] of body.matchAll(/<Obs ([^>]*)\/>/g))
                fromXml.push(Object.fromEntries([...attrs(s), ...attrs(o)].map(([k, v]) => k === "OBS_VALUE" ? ["value", Number(v)] : [k.toLowerCase(), v])))
        const norm = rows => rows.map(r => JSON.stringify(Object.keys(r).sort().map(k => [k, r[k]]))).sort()
        assert.deepStrictEqual(norm(tsv), norm(fromXml))
    })
})
