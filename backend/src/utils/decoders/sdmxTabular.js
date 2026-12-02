/* SDMX data as text tables, as Eurostat serves them besides SDMX-ML:
 *
 *   SDMX-CSV (format=SDMX-CSV): one observation per line
 *     DATAFLOW,LAST UPDATE,freq,indic_sbs,nace_r2,geo,TIME_PERIOD,OBS_VALUE,OBS_FLAG,CONF_STATUS
 *     ESTAT:BD_HGNACE_R(1.0),09/11/26 23:00:00,A,EMP_BRTHR_PC,B-E,AT,2021,0.28,,
 *     ESTAT:BD_HGNACE_R(1.0),09/11/26 23:00:00,A,SAL_NR,R_S_X_S94,SKZZZ,2023,,,C
 *   (SDMX-CSV 2.0 has STRUCTURE / STRUCTURE_ID / ACTION instead of DATAFLOW: same handling)
 *
 *   TSV (format=TSV): one series per line, one column per period, "<value> <flags>" in each cell
 *     freq,indic_sbs,nace_r2,geo\TIME_PERIOD	2013 	2014 	...
 *     A,EMP_BRTHR_PC,B-E,AT1	: 	: 	...	: @C	0.36 	0.51
 *     ":" = no value; the flags after the space are OBS_FLAG letters, "@C" = CONF_STATUS C ("b@C" = both)
 *
 * Both give the observations of the SDMX-ML StructureSpecific file of the same dataset, and as the XML parsers of
 * decoders/sdmx.js produce them (before the labels of the codelists are added by enrichRow):
 *   { <dimension>: code, ..., time_period, value (Number when numeric), obs_flag, conf_status }
 * names lowercased, value / flags only when present (as the attributes of <Obs/>), cells of the TSV with neither a
 * value nor a flag skipped (the SDMX-CSV and the XML do not have them at all).
 * The dimensions come in the order of the file (the order of the DSD); the XML has Eurostat's own order: the light
 * maps reorder them anyway ("reordered": true), in parse mode `dimensions` follows this order.
 *
 * No dependencies, no config, no network: usable by itself.
 *   const { batches, readAll, detectFormat } = require("./sdmxTabular")
 *   for await (const { rows, info } of batches(bufferOrString)) ...
 * From the command line, the rows as JSON lines (labels not added: that needs the dataflow, see decoders/sdmx.js):
 *   node src/utils/decoders/sdmxTabular.js <file.tsv|file.csv> [--limit N] [--format tsv|csv]
 * In the mapper: decodeFrom / sourceDataType "sdmx-csv" or "sdmx-tsv" (sdmxTabularDecoder in decoders/sdmx.js for
 * parse, in parsers/sdmx.js for map). "sdmx-xml" does not use this file.
 */

const CHUNK_SIZE = 64 * 1024
// columns of SDMX-CSV that describe the line, not the observation
const CSV_META_COLUMNS = new Set(["DATAFLOW", "STRUCTURE", "STRUCTURE_ID", "ACTION", "LAST UPDATE"])

function detectFormat(head) {
    const firstLine = head.slice(0, head.search(/\r?\n|$/)).replace(/^﻿/, "")
    if (/^\s*</.test(firstLine))
        throw new Error("XML, not SDMX-CSV / TSV: for SDMX-ML use sdmx-xml")
    if (/^\s*[[{]/.test(firstLine))
        throw new Error("JSON, not SDMX-CSV / TSV")
    if (firstLine.includes("\t")) // "freq,...,geo\TIME_PERIOD<tab>2013 <tab>..."
        return "tsv"
    if (/[,;]/.test(firstLine)) // "DATAFLOW,LAST UPDATE,freq,...", "STRUCTURE,STRUCTURE_ID,ACTION,..."
        return "csv"
    throw new Error("Neither SDMX-CSV nor TSV: " + JSON.stringify(firstLine.slice(0, 120)))
}

// the format of the data; the declared one (decodeFrom "sdmx-csv" / "sdmx-tsv") must be the same: an XML or a TSV read
// as CSV would give rows of garbage, not an error
function checkedFormat(head, declared) {
    const detected = detectFormat(head)
    if (declared && declared !== detected)
        throw new Error(`The data is ${detected.toUpperCase()}, not ${declared.toUpperCase()} as declared (decodeFrom / sourceDataType sdmx-${declared})`)
    return detected
}

const asValue = v => isNaN(Number(v)) ? v : Number(v) // as the XML parsers: "0.28" -> 0.28, other text kept

// RFC 4180 fields: quotes only when needed (Eurostat does not quote codes, but labels with commas would be)
function splitCsvLine(line, separator) {
    if (!line.includes('"'))
        return line.split(separator)
    const fields = []
    let field = "", quoted = false
    for (let i = 0; i < line.length; i++) {
        const ch = line[i]
        if (quoted) {
            if (ch === '"' && line[i + 1] === '"') { field += '"'; i++ }
            else if (ch === '"') quoted = false
            else field += ch
        }
        else if (ch === '"') quoted = true
        else if (ch === separator) { fields.push(field); field = "" }
        else field += ch
    }
    fields.push(field)
    return fields
}

// "ESTAT:BD_HGNACE_R(1.0)" -> { source: "ESTAT", survey: "BD_HGNACE_R" } (as parseDataflowRef in decoders/sdmx.js)
function dataflowInfo(ref) {
    const match = String(ref || "").match(/^([^:]+):([^(]+)(?:\(([^)]+)\))?$/)
    return match ? { source: match[1], survey: match[2] } : {}
}

function csvReader() {
    let header, separator, columns, info
    return {
        line(line, rows) {
            if (!header) {
                line = line.replace(/^\uFEFF/, "")
                separator = line.includes(",") ? "," : ";"
                header = splitCsvLine(line, separator).map(h => h.trim())
                columns = header.map(name => CSV_META_COLUMNS.has(name.toUpperCase()) ? null
                    : name.toUpperCase() === "OBS_VALUE" ? "value" : name.toLowerCase())
                return
            }
            const fields = splitCsvLine(line, separator)
            if (!info) {
                const at = header.findIndex(h => ["DATAFLOW", "STRUCTURE_ID"].includes(h.toUpperCase()))
                info = at >= 0 ? dataflowInfo(fields[at]) : {}
            }
            const row = {}
            for (let i = 0; i < columns.length; i++) {
                const name = columns[i], v = (fields[i] ?? "").trim()
                if (!name || v === "")
                    continue
                row[name] = name === "value" ? asValue(v) : v
            }
            rows.push(row)
        },
        info: () => info || {}
    }
}

function tsvReader() {
    let dimensions, timeDimension, periods
    return {
        line(line, rows) {
            const cells = line.split("\t")
            if (!dimensions) {
                const [names, time] = cells[0].replace(/^\uFEFF/, "").split("\\")
                dimensions = names.split(",").map(name => name.trim().toLowerCase())
                timeDimension = (time || "TIME_PERIOD").trim().toLowerCase()
                periods = cells.slice(1).map(p => p.trim())
                return
            }
            const codes = cells[0].split(",")
            const series = {}
            for (let i = 0; i < dimensions.length; i++)
                series[dimensions[i]] = (codes[i] ?? "").trim()
            for (let p = 0; p < periods.length; p++) {
                const cell = (cells[p + 1] ?? "").trim()
                if (cell === "" || cell === ":")
                    continue
                const space = cell.indexOf(" ")
                const value = space < 0 ? cell : cell.slice(0, space)
                const flags = space < 0 ? "" : cell.slice(space + 1).trim()
                const at = flags.indexOf("@")
                const obsFlag = at < 0 ? flags : flags.slice(0, at)
                const confStatus = at < 0 ? "" : flags.slice(at + 1)
                if (value === ":" && !obsFlag && !confStatus)
                    continue
                const row = { ...series, [timeDimension]: periods[p] }
                if (value !== ":") row.value = asValue(value)
                if (obsFlag) row.obs_flag = obsFlag
                if (confStatus) row.conf_status = confStatus
                rows.push(row)
            }
        },
        info: () => ({})
    }
}

/* The observations in batches of the lines of about 64 KB of text, read from a Buffer, a string or an (async) iterable
 * of Buffers / strings (a stream): { rows, info, format }. info: { source, survey } when the file says it (SDMX-CSV),
 * {} otherwise. options.format: "csv" | "tsv" (default: from the first line). */
async function* batches(input, options = {}) {
    const chunks = typeof input === "string" || Buffer.isBuffer(input) ? chunked(input) : input
    const decoder = new TextDecoder("utf-8")
    let reader, format = options.format ? options.format.replace(/^sdmx-/, "") : null
    let rest = ""
    for await (const chunk of chunks) {
        const text = rest + (typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true }))
        const lastNewline = text.lastIndexOf("\n")
        if (lastNewline < 0) { rest = text; continue }
        rest = text.slice(lastNewline + 1)
        if (!reader) {
            format = checkedFormat(text, format)
            reader = format === "tsv" ? tsvReader() : csvReader()
        }
        const rows = []
        for (const line of text.slice(0, lastNewline).split("\n")) {
            const clean = line.endsWith("\r") ? line.slice(0, -1) : line
            if (clean.trim()) reader.line(clean, rows)
        }
        yield { rows, info: reader.info(), format }
    }
    rest += decoder.decode()
    if (rest.trim()) {
        if (!reader) {
            format = checkedFormat(rest, format)
            reader = format === "tsv" ? tsvReader() : csvReader()
        }
        const rows = []
        reader.line(rest.endsWith("\r") ? rest.slice(0, -1) : rest, rows)
        yield { rows, info: reader.info(), format }
    }
}

function* chunked(input) {
    const buf = Buffer.isBuffer(input) ? input : Buffer.from(input, "utf8")
    for (let i = 0; i < buf.length; i += CHUNK_SIZE)
        yield buf.subarray(i, i + CHUNK_SIZE)
}

async function readAll(input, options) {
    const all = []
    let info = {}, format
    for await (const batch of batches(input, options)) {
        for (const row of batch.rows) all.push(row)
        info = batch.info
        format = batch.format
    }
    return { rows: all, info, format }
}

/* source / survey / timestamp of the rows, as the XML header gives them (extractDatasetInfoFromHeader): the SDMX-CSV
 * says source and survey on each line (DATAFLOW), the TSV says nothing, so the survey comes from the URL
 * (.../data/<code>?...) and the source is ESTAT when the Eurostat dataflow was used ("ESTAT?" otherwise, as the XML
 * without a Sender). timestamp: when the decoding started, as <Prepared> (the time of the extraction) in the XML; the
 * "LAST UPDATE" of the SDMX-CSV is when the dataset changed, not the same thing. */
function datasetInfo(fileInfo, fromUrl, eurostatFlow, timestamp) {
    const fromUrlSurvey = String(fromUrl || "").match(/\/data\/([^/?#]+)/)?.[1]
    return {
        source: fileInfo?.source || (eurostatFlow ? "ESTAT" : "ESTAT?"),
        survey: fileInfo?.survey || fromUrlSurvey?.toUpperCase() || "Unknown dataset",
        timestamp
    }
}

module.exports = { batches, readAll, detectFormat, datasetInfo }

if (require.main === module) {
    const args = process.argv.slice(2)
    const file = args.find(a => !a.startsWith("--") && args[args.indexOf(a) - 1] !== "--limit" && args[args.indexOf(a) - 1] !== "--format")
    const option = name => args.includes(name) ? args[args.indexOf(name) + 1] : undefined
    if (!file) {
        console.error("usage: node sdmxTabular.js <file.tsv|file.csv> [--limit N] [--format tsv|csv]")
        process.exit(2)
    }
    const limit = Number(option("--limit") || Infinity)
    ;(async () => {
        let count = 0
        const fs = require("fs")
        for await (const { rows, info, format } of batches(fs.createReadStream(file), { format: option("--format") })) {
            if (count === 0) console.error(JSON.stringify({ format, ...info }))
            for (const row of rows) {
                if (count++ >= limit) return
                process.stdout.write(JSON.stringify(row) + "\n")
            }
        }
    })().catch(error => { console.error(error.message); process.exit(1) })
}
