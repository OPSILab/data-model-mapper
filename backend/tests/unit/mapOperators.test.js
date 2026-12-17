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
    open: true,
    note: "",
    points: [{ lon: 9.18, lat: 45.46 }, { lon: 9.19, lat: 45.47 }],
    geo: { pts: [{ lon: 1, lat: 2 }] },
    text: "not an array",
    n: { num: "7", flag: "true", f: "nv" }
}

const schema = () => ({
    type: "object",
    properties: {
        coordinates: { type: "array" },
        detail: {
            type: "object", properties: {
                coordinates: { type: "array" }, label: { type: "string" },
                amount: { type: "number" }, count: { type: "integer" }, open: { type: "boolean" }, tags: { type: "array" }
            }
        },
        label: { type: "string" },
        amount: { type: "number" },
        count: { type: "integer" },
        open: { type: "boolean" },
        tags: { type: "array" },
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

    it("idSeparator no longer applies to it", function () {
        assert.strictEqual(map({ label: ["name", "code"] }, { stringArraySeparator: "", idSeparator: "+" }).result.label, "Racks12")
    })
})

describe("encode:base64:concat:<separator>", function () {
    it("only the string, number and boolean fields, in the order of the source; objects and arrays skipped", function () {
        assert.strictEqual(map({ code64: "encode:base64:concat:-" }).result.code64, base64("Racks-12-3-true--not an array"))
    })

    it("an empty separator", function () {
        assert.strictEqual(map({ code64: "encode:base64:concat:" }).result.code64, base64("Racks123truenot an array"))
    })

    it("the list form, as before", function () {
        assert.strictEqual(map({ code64: 'encode:base64:["name","static:-","code"]' }).result.code64, base64("Racks-12"))
    })
})
