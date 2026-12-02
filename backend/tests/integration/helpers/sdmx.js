/* The observations of an SDMX 2.1 message read independently from the mapper, as the oracle of the tests:
 * StructureSpecific (<Series a=".."><Obs TIME_PERIOD=".." OBS_VALUE=".." OBS_FLAG=".."/>) and GenericData
 * (<g:SeriesKey><g:Value id value/>, <g:ObsDimension value/>, <g:ObsValue value/>, <g:Attributes>).
 * Each observation: { obs: { <lowercased id>: code, ... }, value } where value is a number when it reads as one,
 * as the mapper does (isNaN(Number(v)) ? v : Number(v)).
 */
const attrs = text => Object.fromEntries([...text.matchAll(/([\w:.-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]))
const SKIP = new Set(["structureRef", "dataScope", "type", "xsi:type", "s:structureRef", "s:dataScope"])
const toValue = v => isNaN(Number(v)) ? v : Number(v)

function observations(xml, timeDimension = "time_period") {
    const out = []
    if (xml.slice(0, 1000).includes("StructureSpecificData")) {
        for (const [, seriesAttrs, body] of xml.matchAll(/<Series\b([^>]*)>([\s\S]*?)<\/Series>/g)) {
            const series = Object.fromEntries(Object.entries(attrs(seriesAttrs)).filter(([k]) => !SKIP.has(k)).map(([k, v]) => [k.toLowerCase(), v]))
            for (const [, obsAttrs] of body.matchAll(/<Obs\b([^>]*?)\/?>/g)) {
                const obs = { ...series }
                let value
                for (const [k, v] of Object.entries(attrs(obsAttrs)))
                    if (k === "OBS_VALUE") value = toValue(v)
                    else if (!SKIP.has(k)) obs[k.toLowerCase()] = v
                out.push({ obs, value })
            }
        }
        return out
    }
    for (const [, body] of xml.matchAll(/<(?:\w+:)?Series>([\s\S]*?)<\/(?:\w+:)?Series>/g)) {
        const keyBlock = body.match(/<(?:\w+:)?SeriesKey>([\s\S]*?)<\/(?:\w+:)?SeriesKey>/)?.[1] || ""
        const series = Object.fromEntries([...keyBlock.matchAll(/<(?:\w+:)?Value\b([^>]*)\/>/g)].map(m => attrs(m[1])).map(a => [a.id.toLowerCase(), a.value]))
        for (const [, obsBody] of body.matchAll(/<(?:\w+:)?Obs>([\s\S]*?)<\/(?:\w+:)?Obs>/g)) {
            const obs = { ...series }
            const dim = attrs(obsBody.match(/<(?:\w+:)?ObsDimension\b([^>]*)\/>/)?.[1] || "")
            obs[(dim.id || timeDimension).toLowerCase()] = dim.value
            const value = toValue(attrs(obsBody.match(/<(?:\w+:)?ObsValue\b([^>]*)\/>/)?.[1] || "").value)
            const attrBlock = obsBody.match(/<(?:\w+:)?Attributes>([\s\S]*?)<\/(?:\w+:)?Attributes>/)?.[1] || ""
            for (const a of [...attrBlock.matchAll(/<(?:\w+:)?Value\b([^>]*)\/>/g)].map(m => attrs(m[1])))
                obs[a.id.toLowerCase()] = a.value
            out.push({ obs, value })
        }
    }
    return out
}

// one comparable string per observation (keys sorted)
const keyOf = ({ obs, value }) => JSON.stringify(Object.keys(obs).sort().map(k => [k, obs[k]])) + "|" + JSON.stringify(value)

// dimension id (lowercased) -> "<CODELIST>_<version>", from the DimensionList of a dataflow structure
function dimensionCodelists(structureXml) {
    const list = structureXml.match(/<(?:\w+:)?DimensionList[\s\S]*?<\/(?:\w+:)?DimensionList>/)?.[0] || ""
    const result = {}
    for (const [, dimAttrs, body] of list.matchAll(/<(?:\w+:)?Dimension\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?Dimension>/g)) {
        const ref = body.match(/<Ref\b([^>]*class="Codelist"[^>]*)\/?>/)
        if (ref)
            result[attrs(dimAttrs).id.toLowerCase()] = `${attrs(ref[1]).id}_${attrs(ref[1]).version}`
    }
    return result
}

module.exports = { observations, keyOf, dimensionCodelists }
