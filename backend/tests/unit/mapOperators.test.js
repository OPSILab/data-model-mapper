/* Map operators foreach: / toarray: and encode:<encoding>:concat: (src/mapHandler.js), README §4.2 points 4 and 5.
 * Before: foreach: worked only inside an object (at the first level it gave [null]), malformed expressions gave "",
 * null or a hole silently, encode concat put "[object Object]" in the output. See docs/mapping-open-questions.md
 * (A, B, Storico). mapObjectToDataModel called directly, with the real validation.
 * No MongoDB, no server: npm run test:unit (or node --test tests/unit/mapOperators.test.js).
 */
const { describe, it } = require("node:test")
const assert = require("assert")
const config = require("../../config")
const { mapObjectToDataModel } = require("../../src/mapHandler")

const source = {
    name: "Racks",
    code: "12",
    size: 3,
    zero: 0,
    open: true,
    note: "",
    points: [{ lon: 9.18, lat: 45.46 }, { lon: 9.19, lat: 45.47 }],
    geo: { pts: [{ lon: 1, lat: 2 }] },
    text: "not an array",
    n: {
        num: "7", flag: "true", f: "nv", date: "2025-05-06T07:08:09Z", deep: { v: "3 levels" },
        millis: "1759262750467", local: "2024-01-02 10:00", decimal: 3.5, slashed: "02/01/2024", garbage: "v-42"
    }
}

const schema = () => ({
    type: "object",
    properties: {
        // as in a real NGSI data model: without it the NGSI id is an extra field, rejected when allowExtraFields is
        // not set (config.template.js, config.ci.js), and the tests passed only with a config.js that set it
        id: { type: "string" },
        coordinates: { type: "array" },
        detail: {
            type: "object", properties: {
                coordinates: { type: "array" }, label: { type: "string" },
                amount: { type: "number" }, count: { type: "integer" }, open: { type: "boolean" }, tags: { type: "array" },
                when: { type: "string", format: "date-time" }
            }
        },
        label: { type: "string" },
        when: { type: "string", format: "date-time" },
        amount: { type: "number" },
        count: { type: "integer" },
        open: { type: "boolean" },
        tags: { type: "array" },
        numbers: { type: "array", items: { type: "number" } },
        code64: { type: "string" },
        type: { type: "string" }
    }
})

// the mapped object (or undefined when not valid), the errors and the warnings of the report
function map(mapData, requestConfig = {}) {
    const res = { dmm: {} }
    const result = mapObjectToDataModel(1, JSON.parse(JSON.stringify(source)), { ...mapData, type: "static:Test" }, schema(),
        "site", "service", "group", "entitySourceId", false, undefined,
        { ...config, NGSI_entity: false, writers: [], ignoreValidation: false, noSchema: false, ...requestConfig }, res)
    return { result, errors: (res.dmm.errors || []).filter(error => error["Map expression not valid"]), warnings: res.dmm.warnings || [] }
}

const base64 = text => Buffer.from(text, "utf8").toString("base64")

describe("foreach: / toarray:", function () {
    it("at the first level: one array per element of the source array", function () {
        const { result, errors } = map({ coordinates: ["foreach:points,toarray:lon,lat"] })
        assert.deepStrictEqual(result.coordinates, [[9.18, 45.46], [9.19, 45.47]])
        assert.deepStrictEqual(errors, [])
    })

    it("written as a single string, the same", function () {
        assert.deepStrictEqual(map({ coordinates: "foreach:points,toarray:lon,lat" }).result.coordinates, [[9.18, 45.46], [9.19, 45.47]])
    })

    it("inside an object", function () {
        const { result } = map({ detail: { coordinates: ["foreach:points,toarray:lon,lat"], label: "name" } })
        assert.deepStrictEqual(result.detail, { coordinates: [[9.18, 45.46], [9.19, 45.47]], label: "Racks" })
    })

    it("the other items of the array are added in order, before and after", function () {
        const { result } = map({ coordinates: ["static:start", "foreach:points,toarray:lon,lat", "name"] })
        assert.deepStrictEqual(result.coordinates, ["start", [9.18, 45.46], [9.19, 45.47], "Racks"])
    })

    it("a nested source array, with the dot notation", function () {
        assert.deepStrictEqual(map({ coordinates: ["foreach:geo.pts,toarray:lon,lat"] }).result.coordinates, [[1, 2]])
    })

    for (const [title, expression, message] of [
        ["no toarray: part", "foreach:points", /expected "foreach:<array field>,toarray:/],
        ["a body that is not toarray:", "foreach:points,lon", /expected "foreach:<array field>,toarray:/],
        ["a field not in the source", "foreach:missing,toarray:lon", /"missing" is not in the source/],
        ["a field that is not an array", "foreach:text,toarray:lon", /"text" is not an array in the source/],
    ])
        it(`malformed, ${title}: the item is skipped and reported`, function () {
            const { result, errors } = map({ coordinates: [expression, "name"] })
            assert.deepStrictEqual(result.coordinates, ["Racks"])
            assert.strictEqual(errors.length, 1)
            assert.strictEqual(errors[0]["Map expression not valid"], expression)
            assert.match(errors[0].details, /field "coordinates"/)
            assert.match(errors[0].details, message)
        })

    it("malformed inside an object: the other fields of the object stay", function () {
        const { result, errors } = map({ detail: { coordinates: ["foreach:points"], label: "name" } })
        assert.strictEqual(result.detail.label, "Racks")
        assert.strictEqual(errors.length, 1)
        assert.match(errors[0].details, /field "detail"/)
    })

    it("on a field that is not an array: not mapped, reported", function () {
        const { result, errors } = map({ label: ["foreach:points,toarray:lon,lat"] })
        assert.strictEqual(result.label, undefined)
        assert.strictEqual(errors.length, 1)
        assert.match(errors[0].details, /needs an array field, "label" is a string/)
    })

    it("toarray: alone: not mapped, reported", function () {
        const { result, errors } = map({ coordinates: "toarray:lon,lat" })
        assert.strictEqual(result.coordinates, undefined)
        assert.strictEqual(errors.length, 1)
        assert.match(errors[0].details, /only valid inside "foreach:"/)
    })

    it("an array of fields without foreach: as before", function () {
        const { result, errors } = map({ coordinates: ["name", "static:x"] })
        assert.deepStrictEqual(result.coordinates, ["Racks", "x"])
        assert.deepStrictEqual(errors, [])
    })
})

/* The map values whose shape does not match the field (docs/mapping-open-questions.md C, D, E, String Array
 * separator), decided on 2026-12-17: the same result at the first level and inside an object.
 */
describe("dotted paths on every type", function () {
    it("boolean (it gave false whatever the value)", function () {
        assert.strictEqual(map({ open: "n.flag" }).result.open, true)
        assert.strictEqual(map({ detail: { open: "n.flag" } }).result.detail.open, true)
    })

    it("number and integer inside an object (they gave null and the string \"7\")", function () {
        assert.strictEqual(map({ detail: { amount: "n.num" } }).result.detail.amount, 7)
        assert.strictEqual(map({ detail: { count: "n.num" } }).result.detail.count, 7)
        assert.strictEqual(map({ amount: "n.num" }).result.amount, 7)
    })
})

describe("a value that is not an array, on an array field", function () {
    for (const [title, mapData, read] of [
        ["a source field, first level", { tags: "name" }, result => result.tags],
        ["a dotted path, first level", { tags: "n.f" }, result => result.tags],
        ["a source field, inside an object", { detail: { tags: "name", label: "name" } }, result => result.detail.tags],
    ])
        it(`${title}: wrapped in an array, with a warning`, function () {
            const { result, errors, warnings } = map(mapData)
            const value = read(result)
            assert.ok(Array.isArray(value) && value.length === 1, JSON.stringify(value))
            assert.deepStrictEqual(errors, [])
            assert.strictEqual(warnings.length, 1)
            assert.ok(warnings[0]["Map value adapted"])
            assert.match(warnings[0].details, /wrapped in an array/)
        })

    it("a source field that is an array: unchanged, no warning", function () {
        const { result, warnings } = map({ coordinates: "points" })
        assert.deepStrictEqual(result.coordinates, source.points)
        assert.deepStrictEqual(warnings, [])
    })
})

describe("map values that cannot fill the field", function () {
    for (const [title, mapData, field, message] of [
        ["an array of fields on a number, first level", { amount: ["code", "code"] }, "amount", /cannot fill a number field/],
        ["an array of fields on an integer, first level", { count: ["code", "code"] }, "count", /cannot fill an integer field/],
        ["an object on a string, first level", { label: { sub: "name" } }, "label", /an object cannot fill a string field/],
    ])
        it(`${title}: not mapped, reported`, function () {
            const { result, errors } = map(mapData)
            assert.strictEqual(result[field], undefined)
            assert.strictEqual(errors.length, 1)
            assert.match(errors[0].details, message)
        })

    for (const [title, detail, field, message] of [
        ["an array of fields on a number", { amount: ["code", "code"], label: "name" }, "amount", /cannot fill a number field \("amount"\)/],
        ["an array of fields on an integer", { count: ["code", "code"], label: "name" }, "count", /cannot fill an integer field \("count"\)/],
        ["an object on a string", { label: { sub: "name" }, amount: "n.num" }, "label", /an object cannot fill a string field \("label"\)/],
    ])
        it(`inside an object, ${title}: not mapped, reported, the other fields stay`, function () {
            const { result, errors } = map({ detail })
            assert.strictEqual(result.detail[field], undefined)
            assert.strictEqual(Object.keys(result.detail).length, 1)
            assert.strictEqual(errors.length, 1)
            assert.match(errors[0].details, message)
        })
})

describe("String Array separator", function () {
    it("stringArraySeparator, also from the config of the request", function () {
        assert.strictEqual(map({ label: ["name", "code"] }, { stringArraySeparator: "" }).result.label, "Racks12")
        assert.strictEqual(map({ label: ["name", "code"] }, { stringArraySeparator: " " }).result.label, "Racks 12")
        assert.strictEqual(map({ detail: { label: ["name", "code"] } }, { stringArraySeparator: "-" }).result.detail.label, "Racks-12")
    })

    it("filterMatch, unionDelimiter, allowParenthesis from the config of the request (they were read from the server config only)", function () {
        const label = ["static:Via (centro)", "name"]
        assert.strictEqual(map({ label }, { filterMatch: false }).result.label, "Via (centro)Racks")
        assert.strictEqual(map({ label }, { filterMatch: true, unionDelimiter: "|", allowParenthesis: true }).result.label, "|Via (centro)|Racks")
        assert.strictEqual(map({ label }, { filterMatch: true, unionDelimiter: "|", allowParenthesis: false }).result.label, "|Via centro|Racks")
    })

    it("idSeparator no longer applies to it", function () {
        assert.strictEqual(map({ label: ["name", "code"] }, { stringArraySeparator: "", idSeparator: "+" }).result.label, "Racks12")
    })
})

/* Source values and the type of their field (decided 2026-12-17): converted when they can be, otherwise not mapped and
 * reported; missing or "" not mapped (no invented false / 0). The same at the first level and inside an object.
 */
describe("source values converted to the type of the field", function () {
    const both = (field, mapValue) => [map({ [field]: mapValue }), map({ detail: { [field]: mapValue } })]
        .map(({ result, errors }) => ({ value: field in result ? result[field] : result.detail?.[field], errors }))

    for (const [title, field, mapValue, expected] of [
        ["a number on a string field", "label", "size", "3"],
        ["a boolean on a string field", "label", "open", "true"],
        ["\"\" on a string field stays", "label", "note", ""],
        ["a numeric string on a number field", "amount", "code", 12],
        ["a numeric string on an integer field", "count", "code", 12],
        ["\"1\" / true on a boolean field", "open", "open", true],
        ["milliseconds as a string on a date-time field", "when", "n.millis", "2025-09-30T20:05:50.467Z"],
        ["a date without a time zone is UTC", "when", "n.local", "2024-01-02T10:00:00.000Z"],
    ])
        it(`${title}: ${JSON.stringify(expected)}, at both levels`, function () {
            for (const { value, errors } of both(field, mapValue)) {
                assert.strictEqual(value, expected)
                assert.deepStrictEqual(errors, [])
            }
        })

    for (const [title, field, mapValue] of [
        ["missing on a boolean field (it was false)", "open", "nothing"],
        ["\"\" on a number field (it was 0)", "amount", "note"],
        ["missing on a date-time field", "when", "nothing"],
    ])
        it(`${title}: not mapped, no error`, function () {
            for (const { value, errors } of both(field, mapValue)) {
                assert.strictEqual(value, undefined)
                assert.deepStrictEqual(errors, [])
            }
        })

    for (const [title, field, mapValue, message] of [
        ["a word on a number field", "amount", "name", /is not a number/],
        ["3.5 on an integer field", "count", "n.decimal", /is not an integer/],
        ["a word on a boolean field (it was false)", "open", "name", /is not a boolean/],
        ["a boolean on a date-time field (it was 1970)", "when", "open", /is not a date/],
        ["a day/month/year date (it was read month/day)", "when", "n.slashed", /is not a date/],
        ["text that is not a date (\"v-42\" was 2041)", "when", "n.garbage", /is not a date/],
        ["encode: on a number field", "amount", 'encode:base64:["name"]', /"encode:" gives a string/],
        ["an object on a boolean field", "open", { sub: "name" }, /an object cannot fill a boolean field/],
    ])
        it(`${title}: not mapped, reported, at both levels`, function () {
            for (const { value, errors } of both(field, mapValue)) {
                assert.strictEqual(value, undefined)
                assert.strictEqual(errors.length, 1)
                assert.match(errors[0].details, message)
            }
        })
})

describe("items of an array field", function () {
    it("without an items type, as in the source (the first level turned \"12\" into 12)", function () {
        assert.deepStrictEqual(map({ tags: ["name", "code"] }).result.tags, ["Racks", "12"])
        assert.deepStrictEqual(map({ detail: { tags: ["name", "code"] } }).result.detail.tags, ["Racks", "12"])
    })

    it("with an items type, converted; static too, also alone", function () {
        assert.deepStrictEqual(map({ numbers: ["code", "static:5", "size"] }).result.numbers, [12, 5, 3])
        assert.deepStrictEqual(map({ numbers: "static:5" }).result.numbers, [5])
    })

    it("an item that cannot be converted: the whole array is not mapped (the positions would move), reported", function () {
        const { result, errors } = map({ numbers: ["code", "name"] })
        assert.strictEqual(result.numbers, undefined)
        assert.strictEqual(errors.length, 1)
        assert.match(errors[0].details, /item 2: the source value "Racks" is not a number, the array is not mapped/)
    })

    it("one object of the map on an array field: wrapped, with a warning", function () {
        const { result, warnings } = map({ tags: { sub: "name" } })
        assert.deepStrictEqual(result.tags, [{ sub: "Racks" }])
        assert.strictEqual(warnings.length, 1)
    })
})

/* The map comes from the client: it must never be executed. mapHandler used to build "source['<map value>']" and eval
 * it (number fields, date-time fields, dotted items of an array), so a map value could run any code on the server.
 */
describe("map values are data, never code", function () {
    for (const [title, mapData] of [
        ["a dotted path on a number field", { amount: "n.num'] + (globalThis['dmmMapExecuted'] = 1) + source['x" }],
        ["static: on a date-time field", { when: "static:;globalThis['dmmMapExecuted'] = 1" }],
        ["a dotted item of an array inside an object", { detail: { tags: ["n.num'] + (globalThis['dmmMapExecuted'] = 1) + source['x"] } }],
    ])
        it(title, function () {
            delete globalThis.dmmMapExecuted
            map(mapData)
            assert.strictEqual(globalThis.dmmMapExecuted, undefined)
        })

    it("date-time: a dotted path and a static value (static gave nothing)", function () {
        assert.strictEqual(map({ when: "static:2020-01-02T03:04:05Z" }).result.when, "2020-01-02T03:04:05.000Z")
        assert.strictEqual(map({ when: "n.date" }).result.when, "2025-05-06T07:08:09.000Z")
    })

    it("a path of three levels in an array item (the eval read only the last dot)", function () {
        assert.deepStrictEqual(map({ detail: { tags: ["geo.pts", "n.deep.v"] } }).result.detail.tags, [source.geo.pts, "3 levels"])
    })
})

describe("encode:base64:concat:<separator>", function () {
    it("only the string, number and boolean fields, in the order of the source; objects and arrays skipped", function () {
        assert.strictEqual(map({ code64: "encode:base64:concat:-" }).result.code64, base64("Racks-12-3-0-true--not an array"))
    })

    it("an empty separator", function () {
        assert.strictEqual(map({ code64: "encode:base64:concat:" }).result.code64, base64("Racks1230truenot an array"))
    })

    it("the list form, as before", function () {
        assert.strictEqual(map({ code64: 'encode:base64:["name","static:-","code"]' }).result.code64, base64("Racks-12"))
    })
})

/* The NGSI id (decided 2026-12-17). One mapping = one copy of the config, as service.mapData makes per request: the
 * time in the ids is computed at the first row and kept for the others.
 */
describe("NGSI id", function () {
    const { sourceNameForId } = require("../../src/utils/utils")
    // the ids of rows 1 and 2 of one mapping
    function ids(entitySourceId, requestConfig = {}) {
        const mappingConfig = { ...JSON.parse(JSON.stringify(config)), NGSI_entity: true, writers: [], ignoreValidation: false, noSchema: false, mode: "server", ...requestConfig }
        return [1, 2].map(row => {
            const mapData = { label: "name", type: "static:Test" }
            if (entitySourceId !== undefined) mapData.entitySourceId = entitySourceId
            return mapObjectToDataModel(row, JSON.parse(JSON.stringify(source)), mapData, schema(), "site", "service", "group", "entitySourceId",
                true, undefined, mappingConfig, { dmm: {} }).id
        })
    }
    const prefix = "urn:ngsi-ld:Test:site:service:group:"

    it("a source field, a dotted path (it was ignored), the value 0 (it was taken as missing)", function () {
        assert.deepStrictEqual(ids("code"), [prefix + "12", prefix + "12"])
        assert.deepStrictEqual(ids("n.num"), [prefix + "7", prefix + "7"])
        assert.deepStrictEqual(ids("zero"), [prefix + "0", prefix + "0"])
    })

    it("only static values, alone or in an array: a prefix completed with the row (alone it was the same id for every row)", function () {
        assert.deepStrictEqual(ids("static:station"), [prefix + "station-1", prefix + "station-2"])
        assert.deepStrictEqual(ids(["static:station"]), [prefix + "station-1", prefix + "station-2"])
    })

    it("no entitySourceId: <source name>-<time of the mapping>-<row> (it was \"input/-<row>\" for every request)", function () {
        const [first, second] = ids(undefined, { idSourceName: "bikes" })
        const match = first.match(/^urn:ngsi-ld:Test:site:service:group:bikes-(\d{8}T\d{9}Z)-1$/)
        assert.ok(match, first)
        assert.strictEqual(second, prefix + "bikes-" + match[1] + "-2")
    })

    it("no entitySourceId and no source name (inline data): <time>-<row>, a different time for each mapping", async function () {
        const [first] = ids(undefined)
        assert.match(first, /^urn:ngsi-ld:Test:site:service:group:\d{8}T\d{9}Z-1$/)
        await new Promise(resolve => setTimeout(resolve, 5))
        assert.notStrictEqual(ids(undefined)[0], first)
    })

    it("the source name: last part of a path, URL or Minio object, without query and extension", function () {
        assert.strictEqual(sourceNameForId("input/bikes.csv"), "bikes")
        assert.strictEqual(sourceNameForId("C:\\data\\bikes.csv"), "bikes")
        assert.strictEqual(sourceNameForId("https://x.it/a/bikes.csv?y=1#z"), "bikes")
        assert.strictEqual(sourceNameForId("user/PRIVATE GENERIC Data/stations.json"), "stations")
        assert.strictEqual(sourceNameForId("Bike stations"), "Bike stations")
        assert.strictEqual(sourceNameForId(""), undefined)
        assert.strictEqual(sourceNameForId(undefined), undefined)
    })
})

describe("no schema mode", function () {
    // the schema service.js writes for it: every key of the map a placeholder "object"
    const noSchemaMap = mapData => {
        const res = { dmm: {} }
        const placeholder = { type: "object", properties: Object.fromEntries(Object.keys(mapData).map(key => [key, { type: "object" }])) }
        const result = mapObjectToDataModel(1, JSON.parse(JSON.stringify(source)), mapData, placeholder, "site", "service", "group", "entitySourceId",
            false, undefined, { ...config, NGSI_entity: false, writers: [], noSchema: true }, res)
        return { result, errors: res.dmm.errors || [] }
    }

    it("foreach: works (the placeholder \"object\" was taken for a type and gave an error)", function () {
        const { result, errors } = noSchemaMap({ coordinates: ["foreach:points,toarray:lon,lat"] })
        assert.deepStrictEqual(result.coordinates, [[9.18, 45.46], [9.19, 45.47]])
        assert.deepStrictEqual(errors, [])
    })

    it("values as in the source, a String Array as an array", function () {
        assert.deepStrictEqual(noSchemaMap({ a: "code", b: "size", c: ["name", "static:-", "code"] }).result, { a: "12", b: 3, c: ["Racks", "-", "12"] })
    })
})

/* concat:["a","static:-","b"] (decided 2026-12-21): a JSON list of fields (also dotted) and static: values, joined by
 * stringArraySeparator, always a string: also on an array field (wrapped, with a warning) and in no schema mode, where
 * a String Array stays an array. See docs/mapping-open-questions.md (H).
 */
describe("concat:[...]", function () {
    const C = 'concat:["name","static:-","code"]'
    const both = (field, mapValue, requestConfig) => [map({ [field]: mapValue }, requestConfig), map({ detail: { [field]: mapValue } }, requestConfig)]
        .map(({ result, errors, warnings }) => ({ value: field in result ? result[field] : result.detail?.[field], errors, warnings }))

    it("on a string field, at both levels, with stringArraySeparator", function () {
        for (const { value, errors } of both("label", C)) {
            assert.strictEqual(value, "Racks-12")
            assert.deepStrictEqual(errors, [])
        }
        for (const { value } of both("label", C, { stringArraySeparator: " " }))
            assert.strictEqual(value, "Racks - 12")
    })

    it("a comma inside a static value is not ambiguous; dotted paths, three levels too", function () {
        assert.strictEqual(map({ label: 'concat:["name","static:, ","code"]' }).result.label, "Racks, 12")
        assert.strictEqual(map({ label: 'concat:["n.f","static:/","n.deep.v"]' }).result.label, "nv/3 levels")
    })

    it("on an array field: one string, wrapped, with a warning (a String Array gives one item per value)", function () {
        for (const { value, warnings } of both("tags", C)) {
            assert.deepStrictEqual(value, ["Racks-12"])
            assert.strictEqual(warnings.length, 1)
        }
        assert.deepStrictEqual(map({ tags: [C, "code"] }).result.tags, ["Racks-12", "12"])
    })

    it("on a date-time field: the joined text read as a date", function () {
        for (const { value } of both("when", 'concat:["static:2024-01-02","static:T","static:10:00"]'))
            assert.strictEqual(value, "2024-01-02T10:00:00.000Z")
    })

    for (const field of ["amount", "open"])
        it(`on ${field === "amount" ? "a number" : "a boolean"} field: not mapped, reported, at both levels`, function () {
            for (const { value, errors } of both(field, C)) {
                assert.strictEqual(value, undefined)
                assert.strictEqual(errors.length, 1)
                assert.match(errors[0].details, /"concat:" gives a string, it cannot fill a (number|boolean) field/)
            }
        })

    it("a list that is not JSON (concat:a,b): not mapped, reported", function () {
        const { result, errors } = map({ label: "concat:name,static:-,code" })
        assert.strictEqual(result.label, undefined)
        assert.strictEqual(errors.length, 1)
        assert.match(errors[0].details, /a JSON list of fields and static: values/)
    })

    it("in no schema mode: a string, where a String Array stays an array", function () {
        const placeholder = { type: "object", properties: { joined: { type: "object" }, list: { type: "object" } } }
        const result = mapObjectToDataModel(1, JSON.parse(JSON.stringify(source)), { joined: C, list: ["name", "static:-", "code"] }, placeholder,
            "site", "service", "group", "entitySourceId", false, undefined, { ...config, NGSI_entity: false, writers: [], noSchema: true }, { dmm: {} })
        assert.deepStrictEqual(result, { joined: "Racks-12", list: ["Racks", "-", "12"] })
    })

    it("as entitySourceId", function () {
        const result = mapObjectToDataModel(1, JSON.parse(JSON.stringify(source)), { entitySourceId: C, type: "static:Test" }, schema(),
            "site", "service", "group", "entitySourceId", true, undefined,
            { ...JSON.parse(JSON.stringify(config)), NGSI_entity: true, writers: [], ignoreValidation: false, noSchema: false, mode: "server" }, { dmm: {} })
        assert.strictEqual(result.id, "urn:ngsi-ld:Test:site:service:group:Racks-12")
    })
})

/* The schema is one object shared by every row of a mapping (processSource): mapping a row must not change it. In no
 * schema mode and with ignoreValidation the type of each row's value was written into it, so every row was read with
 * the type of the previous one (fixed 2026-12-23). (The validation still sets required / anyOf on it, restoring the
 * values it had: the types are what matter here.)
 */
describe("rows of one mapping share the schema", function () {
    const rows = (values, schemaOfMapping, requestConfig) => values.map((value, index) => {
        const res = { dmm: {} }
        const result = mapObjectToDataModel(index + 1, { v: value }, { v: "v" }, schemaOfMapping, "site", "service", "group", "entitySourceId",
            false, undefined, { ...config, NGSI_entity: false, writers: [], ...requestConfig }, res)
        return { value: result?.v, errors: (res.dmm.errors || []).length }
    })

    it("no schema mode: every row as in its source (\"x\" after 42 was not mapped as \"not a number\")", function () {
        const placeholder = { type: "object", properties: { v: { type: "object" } } }
        assert.deepStrictEqual(rows([42, "x", true, "7"], placeholder, { noSchema: true }),
            [{ value: 42, errors: 0 }, { value: "x", errors: 0 }, { value: true, errors: 0 }, { value: "7", errors: 0 }])
        assert.deepStrictEqual(placeholder.properties, { v: { type: "object" } })
    })

    it("ignoreValidation: the declared type for every row (from the second row it was the type of the previous value)", function () {
        const declared = { type: "object", properties: { v: { type: "number" } } }
        assert.deepStrictEqual(rows(["42", "43"], declared, { ignoreValidation: true }).map(row => row.value), [42, 43])
        assert.deepStrictEqual(declared.properties, { v: { type: "number" } })
    })

    it("ignoreValidation inside objects: the declared types too, as at the first level (they were taken from the values)", function () {
        const { result, errors } = map({ detail: { amount: "code", when: "n.date", tags: "name", open: 'concat:["name","static:-","code"]' } }, { ignoreValidation: true })
        assert.deepStrictEqual(result.detail, { amount: 12, when: "2025-05-06T07:08:09.000Z", tags: ["Racks"] })
        assert.strictEqual(errors.length, 1)
        assert.match(errors[0].details, /"concat:" gives a string, it cannot fill a boolean field/)
    })
})
