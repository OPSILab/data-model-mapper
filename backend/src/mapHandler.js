/*******************************************************************************
 * Data Model Mapper
 *  Copyright (C) 2019 Engineering Ingegneria Informatica S.p.A.
 *  
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * at your option) any later version.
 *  
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *  
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 ******************************************************************************/


const fs = require('fs');
const config = require('../config');
const utils = require('./utils/utils.js');
const validator = require('./schemaHandler.js');
const unorm = require('unorm');
const staticPattern = /static:(.*)/;
const toArrayPattern = /toarray:(.*)/;
const forEachPattern = /foreach:(.*)/;
const dotPattern = /(.*)\.(.*)/;

const logger = require('percocologger')
const Debugger = require('./utils/debugger');
const { type } = require('os');
const report = require('./utils/logger').report;

/* Problems in a map expression found while mapping one row. Issues (a malformed "foreach:", a "toarray:" outside a
 * "foreach:", a map value whose shape cannot fill the field) leave the field or item unmapped and go to
 * res.dmm.errors; warnings (a value adapted to the field, e.g. a scalar wrapped in an array) keep the value and go
 * to res.dmm.warnings. Both are logged. Before, these cases turned silently into "", null or a missing field.
 * mapObjectToDataModel is synchronous, so module-level state per call cannot interleave: the same holds for
 * currentConfig, the per-request config, which the helpers below used to ignore in favour of the module config.
 */
let mapExpressionIssues = []
let mapValueWarnings = []
let currentDestKey
let currentConfig
const mapExpressionIssue = (expression, message) => mapExpressionIssues.push({ field: currentDestKey, expression, message })
const mapValueWarning = (expression, message) => mapValueWarnings.push({ field: currentDestKey, expression, message })
const isForEach = (value) => typeof value === 'string' && value.startsWith("foreach:")
const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const configValue = (key) => (currentConfig || config)[key] ?? config[key]

/* An array field filled with a value that is not an array (a scalar source field, a dotted path to a scalar): the
 * value is kept, wrapped in an array, and the warning says why the output has an array the source did not have.
 */
const asArrayValue = (value, expression) => {
    if (value === undefined || value === null || Array.isArray(value))
        return value
    mapValueWarning(JSON.stringify(expression), `the field is an array and the mapped value is not: wrapped in an array`)
    return [value]
}

/* A SOURCE value converted to the type of its field (decided 2026-12-17), the same at the first level, inside objects
 * and for the items of arrays whose schema declares the items type:
 * - string: numbers and booleans become strings ("" is a value and stays); objects and arrays cannot;
 * - number / integer: numbers, and strings of a number ("42"); integer only whole numbers;
 * - boolean: true / false, "true" / "false" (any case), "1" / "0", 1 / 0;
 * - date-time: a date string, or milliseconds since 1970 as a number or a string of digits (Waze pubMillis, CSV);
 * - missing, null, or "" on a non-string field: not mapped, no error (before: false on a boolean, 0 on a number);
 * - anything else: not mapped, reported (before: NaN, false, a 1970 date, or the field gone in an exception).
 * "static:" values keep their own rule (staticValue: not of the type, the string goes to the validation).
 * Returns { value }, { missing: true } or { error }.
 */
/* A date of the source (decided 2026-12-17): ISO 8601 ("2024-01-02", "2024-01-02T10:00:00Z", "2024-01-02 10:00",
 * "...+01:00"), RFC 2822 ("Tue, 02 Jan 2024 10:00:00 GMT"), or milliseconds since 1970 (a number or a string of
 * digits). Without a time zone: UTC, so the same data gives the same date on every server. Anything else, or a day
 * that does not exist (2024-02-30), is not a date: undefined. Before, new Date(text) took anything ("v-42" became
 * 2041, "02/01/2024" the 1st of February) and read dates without a zone in the time zone of the server.
 */
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,9})?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i
const RFC_DATE = /^(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun),\s*)?(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?\s*(GMT|UT|UTC|Z|[+-]\d{4})?$/i
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const validDateParts = (year, month, day, hour = 0, minute = 0, second = 0) =>
    month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate()
    && hour <= 23 && minute <= 59 && second <= 59
const parseSourceDate = (value) => {
    if (typeof value === 'number')
        return Number.isFinite(value) ? new Date(value) : undefined
    const text = String(value).trim()
    if (/^\d+$/.test(text))
        return new Date(Number(text))
    let match = text.match(ISO_DATE)
    if (match) {
        const [, year, month, day, hour = '00', minute = '00', second = '00', fraction = '', zone] = match
        if (!validDateParts(+year, +month, +day, +hour, +minute, +second))
            return undefined
        const offset = !zone || zone.toUpperCase() === 'Z' ? 'Z' : zone.length === 5 ? zone.slice(0, 3) + ':' + zone.slice(3) : zone
        return new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}${fraction.slice(0, 4)}${offset}`)
    }
    match = text.match(RFC_DATE)
    if (match) {
        const [, day, monthName, year, hour, minute, second = '00', zone] = match
        const month = MONTHS.indexOf(monthName.toLowerCase()) + 1
        if (!validDateParts(+year, month, +day, +hour, +minute, +second))
            return undefined
        const offset = !zone || /^(GMT|UT|UTC|Z)$/i.test(zone) ? 'Z' : zone.slice(0, 3) + ':' + zone.slice(3)
        return new Date(`${year}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}T${hour}:${minute}:${second}${offset}`)
    }
    return undefined
}

const typeWithArticle = (type) => (type === 'integer' ? 'an integer' : 'a ' + type)
const isEncode = (mapValue) => typeof mapValue === 'string' && mapValue.startsWith("encode:")
// the fields an "encode:" string cannot fill: numbers, booleans, dates (on an array field it is wrapped)
const encodeCannotFill = (fieldSchema) => ['number', 'integer', 'boolean'].includes(fieldSchema?.type)
    || (fieldSchema?.type === 'string' && fieldSchema.format === 'date-time')
const fieldKind = (fieldSchema) => fieldSchema?.format === 'date-time' ? 'a date-time' : typeWithArticle(fieldSchema?.type)

/* concat:[...] (decided 2026-12-21): a JSON list of source fields (plain or dotted) and "static:" values, joined by
 * stringArraySeparator like a String Array, but ALWAYS a string: also on an array field (wrapped, with a warning) and
 * in no schema mode, where a String Array stays an array. The list is JSON so that a comma in a value or in a field
 * name is not ambiguous (the other proposal was concat:a,static:-,b). On a date-time field the joined text is read as
 * a date, as a String Array; on a number, integer or boolean field it is an error, as "encode:".
 */
const isConcat = (mapValue) => typeof mapValue === 'string' && mapValue.startsWith("concat:")
const concatCannotFill = (fieldSchema) => ['number', 'integer', 'boolean'].includes(fieldSchema?.type)
const concatValue = (mapValue, source) => {
    let items
    try {
        items = JSON.parse(mapValue.slice("concat:".length))
    } catch (error) {
        items = undefined
    }
    if (!Array.isArray(items) || !items.length || !items.every(item => typeof item === 'string')) {
        mapExpressionIssue(mapValue, `expected concat: and a JSON list of fields and static: values, as concat:["a","static:-","b"]`)
        return undefined
    }
    return handleSourceFieldsArray(items, false, source).result
}
const convertSourceValue = (value, type, format) => {
    const isDate = type === 'string' && format === 'date-time'
    if (value === undefined || value === null || (value === '' && (type !== 'string' || isDate)) || (typeof value === 'string' && value.trim() === '' && type !== 'string'))
        return { missing: true }
    if (isDate) {
        if (typeof value !== 'string' && typeof value !== 'number')
            return { error: `the source value ${JSON.stringify(value)} is not a date` }
        const date = parseSourceDate(value)
        return !date || isNaN(date.getTime())
            ? { error: `the source value ${JSON.stringify(value)} is not a date (ISO 8601, RFC 2822 or milliseconds)` }
            : { value: date.toISOString() }
    }
    if (type === 'string') {
        if (typeof value === 'number' || typeof value === 'boolean')
            return { value: String(value) }
        if (typeof value === 'object')
            return { error: `the source value ${JSON.stringify(value).slice(0, 80)} is not a string` }
        return { value }
    }
    if (type === 'number' || type === 'integer') {
        const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : NaN
        if (!Number.isFinite(number) || (type === 'integer' && !Number.isInteger(number)))
            return { error: `the source value ${JSON.stringify(value).slice(0, 80)} is not ${typeWithArticle(type)}` }
        return { value: number }
    }
    if (type === 'boolean') {
        if (typeof value === 'boolean')
            return { value }
        const text = (typeof value === 'string' || typeof value === 'number') ? String(value).trim().toLowerCase() : undefined
        if (text === 'true' || text === '1')
            return { value: true }
        if (text === 'false' || text === '0')
            return { value: false }
        return { error: `the source value ${JSON.stringify(value).slice(0, 80)} is not a boolean` }
    }
    return { value }
}

/* convertSourceValue for a field: the value, or undefined (not mapped) with the error in the report. */
const sourceValueFor = (value, type, format, expression, key) => {
    const converted = convertSourceValue(value, type, format)
    if (converted.error)
        mapExpressionIssue(JSON.stringify(expression), converted.error + (key ? ` ("${key}")` : ''))
    return converted.value
}

/* The items of an array field converted to the items type of the schema, when it declares one of number / integer /
 * boolean; without it the values stay as in the source (before, the first level guessed "integer" from the first
 * characters of the value). A missing item stays where it is, so the positions do not move. An item that cannot be
 * converted is not skipped, for the same reason ([lon, lat] would become [lat]): the whole field is not mapped.
 */
const convertArrayItems = (value, itemsType, expression) => {
    if (!['number', 'integer', 'boolean'].includes(itemsType) || value === undefined || value === null)
        return value
    const items = Array.isArray(value) ? value : [value]
    const converted = []
    for (const [index, item] of items.entries()) {
        if (item === undefined || item === null) {
            converted.push(item)
            continue
        }
        const result = convertSourceValue(item, itemsType)
        if (result.error) {
            mapExpressionIssue(JSON.stringify(expression), `item ${index + 1}: ${result.error}, the array is not mapped`)
            return undefined
        }
        converted.push(result.missing ? item : result.value)
    }
    return Array.isArray(value) ? converted : converted[0]
}

/* The value of a source field named in the map, plain ("f") or a dotted path ("n.f"). */
const readSourceField = (source, field) => typeof field === 'string' ? extractFromNestedField(source, field) : undefined

function defineFilterMatch(staticMatch) {
    if (configValue('allowParenthesis'))
        return staticMatch[1].match(/^([^\n<>"'=;]*)(\((.*)\))?(.*)$/)
    return staticMatch[1].match(/^([^\(]*)(\((.*)\)|\n|<|>|"|'|=|;|\(|\))(.*)$/)
}

const checkSingleResult = (singleResult, source) => {
    if (typeof singleResult == "object")
        for (let key in singleResult)
            if (typeof singleResult[key] == "function")
                singleResult[key] = singleResult[key](source)
            else if (typeof singleResult[key] == "object")
                singleResult[key] = checkSingleResult(singleResult[key], source)
    return singleResult
}

const loadMap = (mapData) => {

    if (typeof mapData === 'object' && mapData.absolute) {
        logger.info('Loading Map File');
        return new Promise(function (resolve, reject) {
            resolve(JSON.parse(fs.readFileSync(mapData.absolute, 'utf8')));
        });
    } else {

        return new Promise(function (resolve, reject) {
            resolve(mapData);
        });
    }

};

/* Parse the "relaxed JSON" that CSV cells often hold: unquoted keys and values, nested
 * arbitrarily deep, e.g.
 *   [{identifier: e, code: EUR, hasCost: 3, description: [{locale: af, description: 3}]}]
 * The previous implementation chained replaceAll() calls, which cannot handle nesting by
 * construction (it failed with "Expected ',' or ']' after array element"), so this is a
 * small recursive descent parser instead.
 *
 * Typing rule, chosen to match the rest of the pipeline:
 *  - OBJECT property values are type-inferred (number / boolean / null), because nothing
 *    downstream is able to do it for them;
 *  - BARE ARRAY elements are left as strings, because handleSourceFieldsToDestArray
 *    converts them according to the schema's items type (a CSV cell "[1,2,3]" must stay
 *    ["1","2","3"] unless the Data Model declares integer items).
 * Returns the input unchanged when it cannot be parsed, preserving the old contract.
 */
const parseRelaxedJson = (input) => {
    if (typeof input !== 'string')
        return input;
    const text = input.trim();
    if (!text)
        return input;

    // Top-level array scalars are handed back as strings even when they parse as numbers:
    // a CSV cell "[1,2,3]" is valid JSON, but the caller is the one that applies the
    // schema's items type, so returning numbers here would bypass that decision.
    const scalarsAsStrings = (parsed) => Array.isArray(parsed)
        ? parsed.map(element => (typeof element === 'number' || typeof element === 'boolean')
            ? String(element)
            : element)
        : parsed;

    try {
        return scalarsAsStrings(JSON.parse(text)); // already valid JSON
    } catch (error) { /* fall through to the relaxed parser */ }
    if (text[0] !== '[' && text[0] !== '{')
        return input;

    let i = 0;
    const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
    const fail = () => { throw new SyntaxError('unexpected token at position ' + i); };

    const readScalar = (stops) => {
        ws();
        const quote = text[i];
        if (quote === '"' || quote === "'") {
            i++;
            let out = '';
            while (i < text.length && text[i] !== quote) {
                out += (text[i] === '\\' && i + 1 < text.length) ? text[++i] : text[i];
                i++;
            }
            if (text[i] !== quote) fail();
            i++;
            return { raw: out, quoted: true };
        }
        const start = i;
        while (i < text.length && !stops.includes(text[i])) i++;
        return { raw: text.slice(start, i).trim(), quoted: false };
    };

    const coerce = (token) => {
        if (token.quoted) return token.raw;
        const raw = token.raw;
        if (raw === 'true') return true;
        if (raw === 'false') return false;
        if (raw === 'null') return null;
        if (raw !== '' && !isNaN(Number(raw))) return Number(raw);
        return raw;
    };

    const readValue = (stops, inferType) => {
        ws();
        if (text[i] === '{') return readObject();
        if (text[i] === '[') return readArray();
        const token = readScalar(stops);
        return inferType ? coerce(token) : token.raw;
    };

    const readObject = () => {
        i++;
        const out = {};
        ws();
        if (text[i] === '}') { i++; return out; }
        for (;;) {
            const key = readScalar([':', ',', '}']);
            ws();
            if (text[i] !== ':') fail();
            i++;
            out[key.raw] = readValue([',', '}'], true);
            ws();
            if (text[i] === ',') { i++; continue; }
            if (text[i] === '}') { i++; return out; }
            fail();
        }
    };

    const readArray = () => {
        i++;
        const out = [];
        ws();
        if (text[i] === ']') { i++; return out; }
        for (;;) {
            out.push(readValue([',', ']'], false));
            ws();
            if (text[i] === ',') { i++; continue; }
            if (text[i] === ']') { i++; return out; }
            fail();
        }
    };

    try {
        const parsed = readValue([], false);
        ws();
        if (i !== text.length)
            return input; // trailing garbage: safer to hand back the raw value
        return scalarsAsStrings(parsed);
    } catch (error) {
        logger.error('Could not parse relaxed JSON field: ' + error.message);
        return input;
    }
};

const fixBrokenJsonString1 = (field) => parseRelaxedJson(field);

const cleanValue = (value) => {
    let parsed = false
    let valueWithHeadCleaned
    for (let index = 0; (index < value.length) && !parsed; index++)
        if (value[index] == '"') {
            valueWithHeadCleaned = value.substring(index + 1)
            parsed = true
        }
        else if (value[index] == " ")
            valueWithHeadCleaned = value.substring(index + 1)
        else parsed = true
    parsed = false
    let valueWithTailCleaned = valueWithHeadCleaned
    for (let index = valueWithHeadCleaned.length - 1; (index > 0) && !parsed; index--)
        if (valueWithHeadCleaned[index] == '"') {
            valueWithTailCleaned = valueWithHeadCleaned.substring(0, index)
            parsed = true
        }
        else if (valueWithHeadCleaned[index] == " ")
            valueWithTailCleaned = valueWithHeadCleaned.substring(0, index)
        else parsed = true
    return valueWithTailCleaned;
};

const encodingHandler = (mapSourceSubField, source) => {
    let encoding = mapSourceSubField.split(":")[1]
    let outputValue = ""
    mapSourceSubField = mapSourceSubField.split("encode:" + encoding + ":")[1]
    if (mapSourceSubField[0] == "[" && mapSourceSubField[mapSourceSubField.length - 1] == "]") {
        mapSourceSubField = mapSourceSubField.substring(1, mapSourceSubField.length - 1)
        mapSourceSubField = mapSourceSubField.split(",")
        for (let value of mapSourceSubField) {
            value = cleanValue(value);
            if (value.startsWith("static"))
                outputValue = outputValue.concat(value.split("static:")[1])
            else
                outputValue = outputValue.concat(source[value])
        }
    }
    else if (mapSourceSubField.startsWith("concat:")) {
        // encode:<encoding>:concat:<separator> -> every SCALAR field of the source (string, number, boolean), in the
        // order of the source, joined by the separator. Objects and arrays are skipped: they became
        // "[object Object]" or "1,2" in the output. "" counts as a value, so separators stay aligned.
        const separator = mapSourceSubField.split("concat:")[1]
        outputValue = Object.values(source)
            .filter(value => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
            .join(separator)
    }
    return utils.encode(encoding, outputValue)
};



/* Fresh accumulator matching the shape of the map node, so arrays stay arrays. */
const freshContainer = (mapNode) => Array.isArray(mapNode) ? [] : {};

const isStatic = (mapValue) => typeof mapValue === 'string' && mapValue.startsWith("static:");

/* The value of "static:<value>" with the type of its destination field: number / integer give a number
 * ("static:42"), boolean gives true / false ("static:true", any case); any other type, the string as before.
 * A value that is not of that type ("static:abc" on a number, "static:7.5" on an integer, "static:yes" on a boolean)
 * stays the string, so the validation reports the type mismatch instead of a wrong value in the output.
 */
const staticValue = (mapValue, type) => {
    const raw = mapValue.match(staticPattern)[1];
    if (type === 'number' || type === 'integer') {
        const text = raw.trim();
        const number = text === '' ? NaN : Number(text);
        return Number.isFinite(number) && (type === 'number' || Number.isInteger(number)) ? number : raw;
    }
    if (type === 'boolean') {
        const text = raw.trim().toLowerCase();
        return text === 'true' ? true : text === 'false' ? false : raw;
    }
    return raw;
};

/* Resolve a map leaf against the source when the destination schema has no entry for it.
 * Mirrors the schema-less handling done at top level, so that a nested key which is absent
 * from the Data Model still gets its SOURCE VALUE, instead of leaking the raw map value
 * (e.g. a CSV column name or an unstripped "static:" prefix) into the output.
 */
const resolveWithoutSchema = (mapSourceSubField, source) => {
    if (Array.isArray(mapSourceSubField))
        return handleSourceFieldsArray(mapSourceSubField, false, source).result;
    if (typeof mapSourceSubField !== 'string')
        return undefined;
    if (mapSourceSubField.startsWith("static:"))
        return mapSourceSubField.match(staticPattern)[1];
    if (mapSourceSubField.startsWith("encode:"))
        return encodingHandler(mapSourceSubField, source);
    if (isConcat(mapSourceSubField))
        return concatValue(mapSourceSubField, source);
    if (Object.prototype.hasOwnProperty.call(source, mapSourceSubField))
        return source[mapSourceSubField];
    if (mapSourceSubField.includes('.'))
        return extractFromNestedField(source, mapSourceSubField);
    return source[mapSourceSubField];
};

const objectHandler = (parsedSourceKey, normSourceKey, schemaDestKey, source, ignoreValidation) => {
    logger.debug("objectHandler")
    logger.debug({ parsedSourceKey, normSourceKey, schemaDestKey, source })
    for (let key in normSourceKey) {
        logger.debug({ key, schemaDestKey })

        if (!schemaDestKey)
            logger.debug("NO SCHEMA DEST KEY")
        else
            logger.debug("OK SCHEMA DEST KEY")

        let schemaDestSubKey
        if (ignoreValidation) {
            // Only string map values carry the "static:"/"encode:"/"toarray:" operators. Nested
            // objects/arrays must fall through with no sub-schema, otherwise .startsWith() throws
            // and the whole field is silently swallowed by the caller's try/catch.
            if (typeof normSourceKey[key] === 'string') {
                if (source[normSourceKey[key]] !== undefined)
                    schemaDestSubKey = { type: typeof source[normSourceKey[key]] }
                else if (normSourceKey[key].startsWith("static:") || normSourceKey[key].startsWith("encode:") || isConcat(normSourceKey[key]))
                    schemaDestSubKey = { type: "string" }
                else if (normSourceKey[key].startsWith("toarray:"))
                    schemaDestSubKey = { type: "array" }
            }
        }
        else {
            if (schemaDestKey?.properties && !schemaDestKey.oneOf)
                schemaDestSubKey = schemaDestKey.properties[key];
            if (schemaDestKey?.oneOf)
                for (let oneOfElement of schemaDestKey.oneOf)
                    if (oneOfElement.properties && oneOfElement.properties[key])
                        schemaDestSubKey = oneOfElement.properties[key];
        }
        logger.debug({ schemaDestSubKey })

        if (schemaDestSubKey || schemaDestKey?.type == "array") {

            let schemaFieldType = schemaDestSubKey?.type || (schemaDestKey?.type == "string" && "string");
            let schemaFieldFormat = schemaDestSubKey?.format;
            let mapSourceSubField = normSourceKey[key];
            logger.debug({ mapSourceSubField })

            parsedSourceKey[key] = {};
            if (!schemaFieldType)
                schemaFieldType = Array.isArray(normSourceKey) && "array" || typeof normSourceKey
            logger.debug({ schemaFieldType })
            // "static:" of a number / integer / boolean field, or of an item of an array of them (arrays come here too)
            const staticType = Array.isArray(normSourceKey) && schemaDestKey?.type === 'array' ? schemaDestKey.items?.type : schemaFieldType
            if ((staticType === 'number' || staticType === 'integer' || staticType === 'boolean') && isStatic(mapSourceSubField)) {
                logger.debug("static value of a number / integer / boolean field")
                parsedSourceKey[key] = staticValue(mapSourceSubField, staticType)
            } else if (['number', 'integer', 'boolean'].includes(schemaFieldType) && Array.isArray(mapSourceSubField)) {
                // as at the first level: concatenating numbers is almost always a mistake in the map (before: null,
                // or for an integer a TypeError of .split on the array that dropped the whole object)
                mapExpressionIssue(JSON.stringify(mapSourceSubField), `an array of fields cannot fill ${typeWithArticle(schemaFieldType)} field ("${key}")`)
                delete parsedSourceKey[key]
            } else if (isEncode(mapSourceSubField) && encodeCannotFill(schemaDestSubKey)) {
                // as at the first level (before: the field silently not mapped)
                mapExpressionIssue(JSON.stringify(mapSourceSubField), `"encode:" gives a string, it cannot fill ${fieldKind(schemaDestSubKey)} field ("${key}")`)
                delete parsedSourceKey[key]
            } else if (isConcat(mapSourceSubField)) {
                // as at the first level: always a string (an item of a first-level array too, which has no schema here)
                if (concatCannotFill(schemaDestSubKey)) {
                    mapExpressionIssue(mapSourceSubField, `"concat:" gives a string, it cannot fill ${fieldKind(schemaDestSubKey)} field ("${key}")`)
                    delete parsedSourceKey[key]
                } else {
                    let value = concatValue(mapSourceSubField, source)
                    if (value !== undefined && schemaDestSubKey?.type === 'string' && schemaDestSubKey.format === 'date-time')
                        value = sourceValueFor(value, 'string', 'date-time', mapSourceSubField, key)
                    else if (value !== undefined && schemaDestSubKey?.type === 'array')
                        value = asArrayValue(value, mapSourceSubField)
                    if (value === undefined)
                        delete parsedSourceKey[key]
                    else
                        parsedSourceKey[key] = value
                }
            } else if (['string', 'number', 'integer', 'boolean'].includes(schemaFieldType) && isPlainObject(mapSourceSubField)) {
                // as at the first level (before: a TypeError of .includes on the object, the whole object dropped)
                mapExpressionIssue(JSON.stringify(mapSourceSubField), `an object cannot fill ${typeWithArticle(schemaFieldType)} field ("${key}")`)
                delete parsedSourceKey[key]
            } else if (schemaFieldType === 'number' || schemaFieldType === 'integer' || schemaFieldType === 'boolean') {
                logger.debug("schemaFieldType number / integer / boolean")
                // a dotted path too, as at the first level (before: null or the string "7" for numbers, false for a
                // boolean whatever the value); not convertible: not mapped, reported
                parsedSourceKey[key] = sourceValueFor(readSourceField(source, mapSourceSubField), schemaFieldType, undefined, mapSourceSubField, key)
                if (parsedSourceKey[key] === undefined)
                    delete parsedSourceKey[key]
            } else if (schemaFieldType === 'string' && schemaFieldFormat === 'date-time') {
                logger.debug("schemaFieldType === 'string' && schemaFieldFormat === 'date-time'")
                // static, dotted, two columns joined, milliseconds: as at the first level (before: only a plain field,
                // and a value that was not a date threw a RangeError that dropped the whole object)
                const date = isStatic(mapSourceSubField) ? mapSourceSubField.match(staticPattern)[1]
                    : Array.isArray(mapSourceSubField) ? handleSourceFieldsArray(mapSourceSubField, false, source).result
                        : readSourceField(source, mapSourceSubField)
                parsedSourceKey[key] = sourceValueFor(date, 'string', 'date-time', mapSourceSubField, key)
                if (parsedSourceKey[key] === undefined)
                    delete parsedSourceKey[key]
            } else if (schemaFieldType === 'string' && Array.isArray(mapSourceSubField)) {
                logger.debug("schemaFieldType === 'string' && Array.isArray(mapSourceSubField)")
                parsedSourceKey[key] = handleSourceFieldsArray(mapSourceSubField, false, source).result
            } else if (schemaFieldType === 'array' && isPlainObject(mapSourceSubField) && !Array.isArray(normSourceKey)) {
                // one object built from the map on an array field: wrapped, as at the first level (before: dropped)
                parsedSourceKey[key] = asArrayValue(objectHandler(freshContainer(mapSourceSubField), mapSourceSubField, schemaDestSubKey?.items, source, ignoreValidation), mapSourceSubField)
            } else if (schemaFieldType === 'array') {
                logger.debug("schemaFieldType === 'array'");
                parsedSourceKey[key] = handleSourceFieldsToDestArray(mapSourceSubField, source, schemaDestSubKey?.items?.type)
                // a property of type array (not an item of a first-level array, which comes here one item at a time)
                if (!Array.isArray(normSourceKey))
                    parsedSourceKey[key] = asArrayValue(parsedSourceKey[key], mapSourceSubField)
                if (parsedSourceKey[key] === undefined)
                    delete parsedSourceKey[key]
            }
            else if (schemaFieldType === 'string' && typeof mapSourceSubField === 'string' && (mapSourceSubField.startsWith("static:") || mapSourceSubField == "")) {
                logger.debug("schemaFieldType === 'string' && typeof mapSourceSubField === 'string' && (mapSourceSubField.startsWith(static:) || mapSourceSubField == '')")
                if (mapSourceSubField == "") mapSourceSubField = "static:"
                parsedSourceKey[key] = mapSourceSubField.match(staticPattern)[1]
                if (typeof parsedSourceKey[key] != "string")
                    parsedSourceKey[key] = parsedSourceKey[key].toString()
            } else if (schemaFieldType === 'string' && typeof mapSourceSubField === 'string' && (mapSourceSubField.startsWith("encode:"))) {
                logger.debug("schemaFieldType === 'string' && typeof mapSourceSubField === 'string' && (mapSourceSubField.startsWith(encode:))")
                parsedSourceKey[key] = encodingHandler(mapSourceSubField, source)
                if (typeof parsedSourceKey[key] != "string")
                    parsedSourceKey[key] = parsedSourceKey[key].toString()
            }
            else if (schemaFieldType === 'object') {
                logger.debug("schemaFieldType === 'object'")
                // A STRING here names a source field holding the whole nested object
                // ("obs": "obs"). Handing it to objectHandler made it iterate the string's
                // characters via for...in, producing {"0": "..."}. Same case already handled
                // at top level; see docs/mapping-open-questions.md group E.
                parsedSourceKey[key] = (typeof mapSourceSubField === 'string')
                    ? resolveWithoutSchema(mapSourceSubField, source)
                    // Accumulate into a FRESH object: passing mapSourceSubField as destination
                    // mutated the map in place and left unmatched sub-keys holding the raw value.
                    : objectHandler(freshContainer(mapSourceSubField), mapSourceSubField, schemaDestSubKey, source, ignoreValidation)
            } else if (schemaFieldType === 'string') {
                // plain or dotted; numbers and booleans become strings, as at the first level (before: kept as they
                // were, and the validation dropped them)
                parsedSourceKey[key] = sourceValueFor(readSourceField(source, mapSourceSubField), 'string', undefined, mapSourceSubField, key)
                if (parsedSourceKey[key] === undefined)
                    delete parsedSourceKey[key]
            } else {  // plain or dotted, no type to convert to
                logger.debug("plain or dotted field")
                parsedSourceKey[key] = readSourceField(source, mapSourceSubField);
            }
            logger.debug({ parsedSourceKey, key, includes: key.includes('.') })

        }
        else if (Array.isArray(normSourceKey) && schemaDestKey?.type == "string")
            parsedSourceKey = handleSourceFieldsArray(normSourceKey, false, source).result;
        else {
            // No schema entry for this sub-key: resolve it against the source anyway, or drop it.
            // Never leave the raw map value in the output.
            let mapSourceSubField = normSourceKey[key];
            if (typeof mapSourceSubField === 'object' && mapSourceSubField !== null)
                parsedSourceKey[key] = objectHandler(freshContainer(mapSourceSubField), mapSourceSubField, undefined, source, ignoreValidation);
            else {
                let resolved = resolveWithoutSchema(mapSourceSubField, source);
                if (resolved !== undefined)
                    parsedSourceKey[key] = resolved;
                else
                    delete parsedSourceKey[key];
            }
        }
    }
    return parsedSourceKey;
};

const extractFromNestedField = (source, field) => {
    logger.debug("extractFromNestedField", field)
    // a field whose name has a dot (a CSV / Excel column "n. civico") is that field, not a path
    if (source && typeof field === 'string' && Object.prototype.hasOwnProperty.call(source, field))
        return source[field]
    let layers
    try {
        layers = field.split('.')
    }
    catch (error) {
        logger.error(error.message)
    }
    let value = source
    for (let sublayer in layers) {
        // a missing step of the path: undefined (it was a TypeError, and the field was dropped with an error)
        if (value === undefined || value === null)
            return undefined
        value = value[layers[sublayer]]
    }
    return value
};

/**
 *
 * This function takes in input the source object, uses map object to map to a destination data Model
 * @param {"Input row index"} rowNumber The input source row index. The parser iterates in the input file and calls this mapping function for each row
 * @param {"Source file"} source The input source file
 * @param {"Map file"} map The input map file
 * @param {"Destination schema"} modelSchema The destination schema/data model 
 */
const mapObjectToDataModel = (rowNumber, source, map, modelSchema, site, service, group, entityIdField, NGSI_entity, minioObj, config, res) => {
    //TODO try throwing an error here to see if process.js error not been catched by controller.js is fixed

    logger.debug({ rowNumber, source, map, entityIdField, service, group })
    var result = {};
    // If the destKey is entityIdField and has only "static:" fields, the pair value indicates only an ID prefix
    // The resulting string will be concatenated with rowNumber
    var isIdPrefix = false;
    mapExpressionIssues = []
    mapValueWarnings = []
    currentConfig = config
    for (var mapDestKey in map)
        try {
            currentDestKey = mapDestKey
            let mapSourceKey = map[mapDestKey]; // sourceField map object or key-value pair
            let singleResult = undefined;
            logger.debug(modelSchema)
            let schemaDestKey = modelSchema.allOf?.[0]?.properties?.[mapDestKey] || modelSchema.properties?.[mapDestKey];
            if (schemaDestKey || mapDestKey === entityIdField || config.ignoreValidation) {//  Check if destKey is present in modelSchema ?
                if ((config.ignoreValidation || config.noSchema) && source[map[mapDestKey]]) {
                    logger.debug(modelSchema)
                    if(modelSchema.allOf)
                        modelSchema.allOf[0].properties[mapDestKey] = { "type": typeof source[map[mapDestKey]] }//TODO FIX : questo non funziona se map[mapDestKey] ha un .
                    else 
                        modelSchema.properties[mapDestKey] = { "type": typeof source[map[mapDestKey]] }
                    logger.debug(modelSchema.allOf?.[0].properties || modelSchema.properties)
                }
                var normSourceKey = JSON.parse(unorm.nfc(JSON.stringify(mapSourceKey)));// Normalize encoding, avoiding problems 
                let parsedSourceKey = normSourceKey;// Initialize with normalized Source Key, can be replaced in the specific cases below
                logger.debug({ schemaDestKey, normSourceKey })
                if (mapDestKey == "Field 31")
                    logger.debug("This might be a test. Expected choise is objec/arraytHandler")
                if (mapDestKey == entityIdField) {
                    logger.debug("entityIdField")
                    if (Array.isArray(normSourceKey) && normSourceKey.length !== 0) {
                        // the parts of the id are joined by idSeparator; any other string array by stringArraySeparator
                        let resIdFields = handleSourceFieldsArray(normSourceKey, false, source, configValue('idSeparator') ?? "");
                        parsedSourceKey = resIdFields.result;
                        isIdPrefix = resIdFields.isOnlyStatic;
                    }
                    else if (normSourceKey.startsWith("static:")) {
                        parsedSourceKey = normSourceKey.match(staticPattern)[1]
                        // only static: a prefix, completed with the row number, as an array of only static values
                        // (decided 2026-12-17; before: the same id for every row, each overwriting the previous in Orion)
                        isIdPrefix = true
                    }
                    else if (normSourceKey.startsWith("encode:"))
                        parsedSourceKey = encodingHandler(normSourceKey, source) //TODO align
                    else if (isConcat(normSourceKey))
                        // joined by stringArraySeparator, as anywhere else: an array of fields is the form joined by idSeparator
                        parsedSourceKey = concatValue(normSourceKey, source)
                    else
                        // a dotted path too, as in the README example ("properties.BIKE_SH"); it was ignored and the id
                        // fell back to the one built from the row number
                        parsedSourceKey = readSourceField(source, normSourceKey)
                }
                else if (isForEach(normSourceKey) || Array.isArray(normSourceKey) && normSourceKey.some(isForEach)) {
                    // "foreach:" builds the array from the whole map value. The generic route below sends
                    // arrays to objectHandler, which takes them apart element by element and gave [null].
                    // in no schema mode every field is a placeholder "object" (service.js): not a type to check against
                    if (schemaDestKey && schemaDestKey.type !== 'array' && !config.noSchema) {
                        mapExpressionIssue(JSON.stringify(normSourceKey), `"foreach:" needs an array field, "${mapDestKey}" is a ${schemaDestKey.type}`)
                        continue
                    }
                    if (Array.isArray(normSourceKey) && !normSourceKey.every(value => typeof value === 'string')) {
                        mapExpressionIssue(JSON.stringify(normSourceKey), `"foreach:" can only be combined with strings in the same array`)
                        continue
                    }
                    parsedSourceKey = handleSourceFieldsToDestArray(Array.isArray(normSourceKey) ? normSourceKey : [normSourceKey], source, schemaDestKey?.items?.type)
                }
                // Map values whose shape cannot fill the field. Before, the array went into the number field as it
                // was and the object into the string field (the generic route below sends both to objectHandler).
                else if (Array.isArray(normSourceKey) && ['number', 'integer', 'boolean'].includes(schemaDestKey?.type)) {
                    // concatenating numbers ("42", "42" -> 4242) is almost always a mistake in the map
                    mapExpressionIssue(JSON.stringify(normSourceKey), `an array of fields cannot fill ${typeWithArticle(schemaDestKey.type)} field`)
                    continue
                }
                else if (isPlainObject(normSourceKey) && ['string', 'number', 'integer', 'boolean'].includes(schemaDestKey?.type)) {
                    mapExpressionIssue(JSON.stringify(normSourceKey), `an object cannot fill ${typeWithArticle(schemaDestKey.type)} field`)
                    continue
                }
                else if (isEncode(normSourceKey) && encodeCannotFill(schemaDestKey)) {
                    // "encode:" gives a string (before: the field was silently not mapped)
                    mapExpressionIssue(JSON.stringify(normSourceKey), `"encode:" gives a string, it cannot fill ${fieldKind(schemaDestKey)} field`)
                    continue
                }
                else if (isConcat(normSourceKey)) {
                    // always a string, whatever the field (see concatValue); in no schema mode the placeholder "object"
                    // of every field is none of the types below, so the string is kept as it is
                    if (concatCannotFill(schemaDestKey)) {
                        mapExpressionIssue(normSourceKey, `"concat:" gives a string, it cannot fill ${fieldKind(schemaDestKey)} field`)
                        continue
                    }
                    parsedSourceKey = concatValue(normSourceKey, source)
                    if (parsedSourceKey !== undefined && schemaDestKey?.type === 'string' && schemaDestKey.format === 'date-time')
                        parsedSourceKey = sourceValueFor(parsedSourceKey, 'string', 'date-time', normSourceKey)
                    else if (parsedSourceKey !== undefined && schemaDestKey?.type === 'array')
                        parsedSourceKey = asArrayValue(parsedSourceKey, normSourceKey)
                    if (parsedSourceKey === undefined)
                        continue
                }
                else if (isPlainObject(normSourceKey) && schemaDestKey?.type === 'array')
                    // one object built from the map: wrapped, as a single value (before: the object in the array field)
                    parsedSourceKey = asArrayValue(objectHandler(freshContainer(normSourceKey), normSourceKey, schemaDestKey.items, source, config.ignoreValidation), normSourceKey)
                else if (Array.isArray(normSourceKey) && schemaDestKey?.type === 'string') {
                    // String Array, joined; on a date-time field the joined text is read as a date (date and time in two
                    // columns). The generic route below sent it to objectHandler, which joined it without the date.
                    parsedSourceKey = handleSourceFieldsArray(normSourceKey, false, source).result
                    if (schemaDestKey.format === 'date-time')
                        parsedSourceKey = sourceValueFor(parsedSourceKey, 'string', 'date-time', normSourceKey)
                    if (parsedSourceKey === undefined)
                        continue
                }
                else if (Array.isArray(normSourceKey) && schemaDestKey?.type === 'array' && normSourceKey.every(value => typeof value === 'string')) {
                    // the items in order, with the items type of the schema, as inside an object (the generic route
                    // below took them one at a time and guessed numbers from the content: "42" became 42)
                    parsedSourceKey = handleSourceFieldsToDestArray(normSourceKey, source, schemaDestKey.items?.type)
                    if (parsedSourceKey === undefined)
                        continue
                }
                else if (schemaDestKey && schemaDestKey.type === 'object' || typeof normSourceKey === 'object') //TODO fix : gli array vengono dirottati qui e funziona solo perché l'ho adattato anche agli array, però meglio utilizzare la funzione giusta per gli array...
                    // An object destination whose map value is a STRING names a source field
                    // holding the whole nested object (e.g. "obs": "obs"): resolve it directly.
                    // objectHandler expects the map node to MIRROR the destination structure,
                    // so handing it a string made it iterate the string's characters ("o","b","s")
                    // and return {}.
                    // TODO per-field alternative: expand the string into a synthetic map node
                    // ({ geo: "obs.geo", ... }) so the normal objectHandler flow validates each
                    // field. Note it must map onto dotted PATHS, not onto the source values.
                    parsedSourceKey = (schemaDestKey?.type === 'object' && typeof normSourceKey === 'string')
                        ? resolveWithoutSchema(normSourceKey, source)
                        // Fresh accumulator: parsedSourceKey is still === normSourceKey (the map)
                        // here, so reusing it mutated the map and leaked raw map values.
                        : objectHandler(freshContainer(normSourceKey), normSourceKey, schemaDestKey, source, config.ignoreValidation)
                else if (schemaDestKey && schemaDestKey.type === 'array') {
                    logger.debug("schemaDestKey && schemaDestKey.type === 'array'")
                    logger.debug({ source, normSourceKey })
                    // the items type of the schema only (getArrayItemType guessed "integer" from the first characters)
                    parsedSourceKey = asArrayValue(handleSourceFieldsToDestArray(normSourceKey, source, schemaDestKey.items?.type), normSourceKey)
                    logger.debug("parsedSourceKeySet", { parsedSourceKey })
                    if (parsedSourceKey === undefined)
                        continue
                }
                else if (schemaDestKey && (schemaDestKey.type === 'number' || schemaDestKey.type === 'integer')) {
                    logger.debug("schemaDestKey && (schemaDestKey.type === 'number' || schemaDestKey.type === 'integer')")
                    if (isStatic(normSourceKey))
                        parsedSourceKey = staticValue(normSourceKey, schemaDestKey.type);
                    else {
                        // Never eval the map: "source" + the map value was executed, so a map value could run any code
                        // on the server. readSourceField walks the path one key at a time.
                        parsedSourceKey = sourceValueFor(readSourceField(source, normSourceKey), schemaDestKey.type, undefined, normSourceKey)
                        if (parsedSourceKey === undefined)
                            continue
                    }
                }
                else if (schemaDestKey && (schemaDestKey.type === 'boolean')) {
                    logger.debug("schemaDestKey && (schemaDestKey.type === 'boolean')")
                    // readSourceField: a dotted path ("n.flag") read source["n.flag"], undefined, so false whatever the value
                    parsedSourceKey = isStatic(normSourceKey) ? staticValue(normSourceKey, 'boolean') : sourceValueFor(readSourceField(source, normSourceKey), 'boolean', undefined, normSourceKey)
                    if (parsedSourceKey === undefined)
                        continue
                }
                else if (schemaDestKey && schemaDestKey.type === 'string') {
                    logger.debug("schemaDestKey && schemaDestKey.type === 'string'")
                    if (schemaDestKey.format === 'date-time') {
                        // Never eval the map (a "static:" value went into the eval as it was, so it could run any code);
                        // that also made "static:<date>" fail, a ReferenceError that dropped the field.
                        var date = isStatic(normSourceKey) ? normSourceKey.match(staticPattern)[1] : readSourceField(source, normSourceKey);
                        parsedSourceKey = sourceValueFor(date, 'string', 'date-time', normSourceKey)
                        if (parsedSourceKey === undefined)
                            continue;
                    }
                    else if (Array.isArray(normSourceKey))
                        parsedSourceKey = handleSourceFieldsArray(normSourceKey, false, source).result
                    else if (typeof normSourceKey === 'string' && normSourceKey.startsWith("static:"))
                        parsedSourceKey = normSourceKey.match(staticPattern)[1]
                    else if (typeof normSourceKey === 'string' && normSourceKey.startsWith("encode:"))
                        parsedSourceKey = encodingHandler(normSourceKey, source)//TODO align if not yet
                    else {
                        // plain or dotted; numbers and booleans become strings (before: numbers only, and not on a
                        // dotted path)
                        parsedSourceKey = sourceValueFor(readSourceField(source, normSourceKey), 'string', undefined, normSourceKey)
                        if (parsedSourceKey === undefined)
                            continue
                    }
                }
                else {
                    logger.error("No schemaDestKey")
                    if (Array.isArray(normSourceKey)) {
                        let destFieldArray, destFieldString
                        if (schemaDestKey?.oneOf)
                            for (let oneOfElement of schemaDestKey.oneOf)
                                if (oneOfElement.type === 'array')
                                    destFieldArray = oneOfElement
                                else if (oneOfElement.type === 'string')
                                    destFieldString = oneOfElement
                        if (schemaDestKey?.type === 'array')
                            parsedSourceKey = handleSourceFieldsToDestArray(normSourceKey, source, destFieldArray?.items?.type)
                        else {
                            // Only coerce to number when the schema actually says so; with no schema
                            // (e.g. ignoreValidation) keep the raw values instead of producing NaN.
                            let resIdFields = handleSourceFieldsArray(normSourceKey, (schemaDestKey && !destFieldString) ? 'number' : false, source);
                            parsedSourceKey = resIdFields.result;
                            isIdPrefix = resIdFields.isOnlyStatic;
                        }
                    }
                    else if (typeof normSourceKey === 'string' && normSourceKey.startsWith("static:"))
                        parsedSourceKey = normSourceKey.match(staticPattern)[1]
                    else if (typeof normSourceKey === 'string' && normSourceKey.startsWith("encode:"))
                        parsedSourceKey = encodingHandler(normSourceKey, source)//TODO align if not yet
                    else if (normSourceKey.includes('.'))
                        parsedSourceKey = extractFromNestedField(source, normSourceKey)
                    else if (typeof normSourceKey === 'object')
                        parsedSourceKey = objectHandler(parsedSourceKey, normSourceKey, schemaDestKey, source, config.ignoreValidation)
                    else
                        parsedSourceKey = source[normSourceKey]
                }
                //if (typeof parsedSourceKey == "string")
                //    parsedSourceKey = parsedSourceKey.replaceAll('"', '')
                //parsedSourceKey = check(parsedSourceKey)
                //logger.debug({ mapDestKey, parsedSourceKey: parsedSourceKey.toString(), keys: typeof parsedSourceKey == "object" ? Object.keys(parsedSourceKey) : "not an object", coordinatesIfLocation: parsedSourceKey.coordinates?.toString() })
                logger.debug({ parsedSourceKey })//, parsedSourceKey.toString())
                /*let tempObj
                if (Array.isArray(parsedSourceKey)) {
                    tempObj = {}
                    for (let i in parsedSourceKey)
                        tempObj[i] = parsedSourceKey[i]
                }*/
                try {
                    // the mapped value is always data: the map is JSON and no handler builds a function any more (they
                    // used to generate code with new Function, run through json-mapper's makeConverter)
                    singleResult = { [mapDestKey]: parsedSourceKey }
                    //singleResult = converter(source);
                    logger.debug({ singleResult })
                    //singleResult = checkSingleResult(singleResult, source)
                    /*let tempSingleResult
                    if (tempObj) {
                        tempSingleResult = []
                        for (let key in tempObj)
                            tempSingleResult.push(tempObj[key])
                        singleResult = tempSingleResult
                    }*/

                } catch (error) {
                    logger.error(`There was an error: ${error} while processing ${parsedSourceKey} field`);
                    continue;
                }

                /********************* Check if mapping result is valid ************************************************/

                let emptyObject = true;
                for (let a in singleResult) emptyObject = false
                if (emptyObject) singleResult[mapDestKey] = extractFromNestedField(source, normSourceKey)

                if (singleResult && Object.entries(singleResult).length !== 0
                    && (mapDestKey == entityIdField || checkPairWithDestModelSchema(singleResult, mapDestKey, modelSchema, rowNumber, config, res))) {

                    // Additional processing of sourceValue (e.g. filtering or concatenation with other fields)
                    // .....
                    // Add the mapped singleResult and the destination key to result object
                    result[mapDestKey] = singleResult[mapDestKey];

                }
                else if (singleResult[mapDestKey] && (singleResult[mapDestKey][0] == "[")) {
                    result[mapDestKey] = singleResult[mapDestKey].substring(1, singleResult[mapDestKey].length - 1).split(',');
                }
                else if (config.ignoreValidation)
                    result[mapDestKey] = singleResult[mapDestKey];
                else {
                    logger.debug(`Skipping source field: ${JSON.stringify(mapSourceKey)} because the value ${JSON.stringify(singleResult)} is not valid for mapped key: ${mapDestKey}`);
                }

            }
            else {
                logger.info(`The mapped key: ${mapDestKey} is not present in the selected Data Model Schema`);
            }
        }
        catch (error) {
            logger.error(error);
        }

    if (((NGSI_entity == undefined) && config.NGSI_entity || NGSI_entity).toString() === 'true') {

        // Append type field, according to the Data Model Schema
        try {
            //logger.debug(result)
            if (!result.type)
                result.type = modelSchema?.allOf ? modelSchema.allOf ? modelSchema.allOf[0]?.properties?.type?.enum ? modelSchema.allOf[0]?.properties?.type?.enum[0] : modelSchema?.properties?.type?.enum ? modelSchema.properties.type.enum[0] || "Thing" : "Thing" : "Thing" : "Thing";
            result.type = result.type.replaceAll(" ", "")
            // Generate unique id for the mapped object (according to Id Pattern)
            result.id = utils.createSynchId(
                result ? result.type : "",
                //"", 
                site,// || "",
                service,// || "",
                group,// || "",
                result ? result[entityIdField] : "",
                isIdPrefix || "",
                rowNumber,
                NGSI_entity,
                config
            );
            delete result[entityIdField];
            result.id = result.id.replaceAll(" ", "")
        } catch (error) {
            logger.error(error)

            logger.error("UnknownEntity")
        }
    }
    else
        // Presence check, not a truthiness one: an entityIdField mapped to an empty string
        // (e.g. "static:") is a legitimate prefix, and testing it as falsy skipped the row
        // index altogether, leaving "" instead of "1".
        if (result[entityIdField] !== undefined && result[entityIdField] !== null)
            result[entityIdField] = ('' + result[entityIdField]).concat(rowNumber)

    if (mapExpressionIssues.length) {
        if (res?.dmm && !res.dmm.errors) res.dmm.errors = []
        for (const issue of mapExpressionIssues) {
            const details = `Source Row/Object number ${rowNumber}, field "${issue.field}": ${issue.message}`
            logger.warn(details)
            res?.dmm?.errors.push({ "Map expression not valid": issue.expression, details })
        }
        mapExpressionIssues = []
    }
    if (mapValueWarnings.length) {
        if (res?.dmm && !res.dmm.warnings) res.dmm.warnings = []
        for (const warning of mapValueWarnings) {
            const details = `Source Row/Object number ${rowNumber}, field "${warning.field}": ${warning.message}`
            logger.warn(details)
            res?.dmm?.warnings.push({ "Map value adapted": warning.expression, details })
        }
        mapValueWarnings = []
    }

    /** Once we added only valid mapped single entries, let's do a final validation against the whole final mapped object
    * Despite single validations, the following one is mandatory to be successful
    **/
    if (checkResultWithDestModelSchema(result, mapDestKey, modelSchema, rowNumber, config, res)) {
        logger.debug('Mapped object, number: ' + rowNumber + ' is compliant with target Data Model');
        report.info('Mapped object, number: ' + rowNumber + ' is compliant with target Data Model');
        config.validCount++;
        return result;

    } else {

        report.info('--------------------------------------------------------------------------------\n' +
            'Mapped object, number:' + rowNumber + ', id: ' + result.id + ' is not compliant with target Data Model! Skipping!\n' +
            JSON.stringify(result) +
            '\n--------------------------------------------------------------------------------\n');

        logger.debug('Mapped object, number: ' + rowNumber + ', id: ' + result.id + ' is not compliant the target Data Model! Skipping!');
        config.unvalidCount++;
        return undefined;
    }

};

/* This function takes in input the source value to be mapped with a destination object, coming from the Data Model Schema
*  and checks if constraints present in the destination Model object are met by the source value
**/
const checkPairWithDestModelSchema = (mappedObject, destKey, modelSchema, rowNumber, config, res) => {

    //if (config.noSchema)
    //        return true
    var result = validator.validateSourceValue(mappedObject, modelSchema, true, rowNumber, config, res);
    logger.debug("Object number : ", rowNumber)
    logger.trace("Validator result : ", result)
    return result;

};

/* This function takes in input the final whole mapped object and validate it against the destination Data Model Schema
 **/
const checkResultWithDestModelSchema = (mappedObject, destKey, modelSchema, rowNumber, config, res) => {

    //if (config.noSchema)
    //    return true
    return validator.validateSourceValue(mappedObject, modelSchema, false, rowNumber, config, res);

};

/* Concatenates fields of the source array into a string (Source is array, dest is string)
 */
/* String Array: the values joined into one string. The separator is stringArraySeparator (default ""), except for
 * the parts of the id, joined by idSeparator (the caller passes it). Before, both used idSeparator, read only from the
 * module config: "+" in the template ("Via", "Roma" -> "Via+Roma"), and a value in the request was ignored.
 */
const handleSourceFieldsArray = (sourceFieldArray, sourceFieldType, source, separator = configValue('stringArraySeparator') ?? "") => {
    logger.debug("handleSourceFieldsArray", { sourceFieldArray, sourceFieldType, source })

    var finalArray = [];
    var isOnlyStatic = true;
    var isNumber = (sourceFieldType && sourceFieldType === 'number');
    // If value of string array startwith "static:" it is a static string to be concatenated,
    // not the name of the source field.
    sourceFieldArray.forEach(function (value, index, array) {

        // concat: first: staticPattern is not anchored, and the "static:" inside its list was taken for the value
        if (isConcat(value)) {
            isOnlyStatic = false;
            finalArray[index] = concatValue(value, source);
            return
        }
        var staticMatch = value.match(staticPattern);
        if (staticMatch && staticMatch.length > 0) {
            // filter forbidden characters
            // filterMatch, unionDelimiter, allowParenthesis: from the config of the request too (configValue)
            if (configValue('filterMatch')) {
                var filterMatch = undefined;
                //if (!(filterMatch = staticMatch[1].match(/^([^\n<>"'=;]*)(\((.*)\))?(.*)$/)))
                if (!(filterMatch = defineFilterMatch(staticMatch)))
                    finalArray[index] = staticMatch[1];
                else if (filterMatch.length === 1)
                    finalArray[index] = ' ';
                else if (filterMatch.length === 5)
                    finalArray[index] = (configValue('unionDelimiter') ?? "") + filterMatch[1] + (filterMatch[3] ? filterMatch[3] : "") + filterMatch[4] + (configValue('unionDelimiter') ?? "");
                else
                    finalArray[index] = (configValue('unionDelimiter') ?? "") + filterMatch[1] + filterMatch[4] + (configValue('unionDelimiter') ?? "");
            }
            else
                finalArray[index] = staticMatch[1]
        } else {
            isOnlyStatic = false;
            // plain or dotted: every level of the path (the walk here split on the last dot only, "a.b.c" read
            // source["a.b"]["c"], and a missing step threw, dropping the field)
            finalArray[index] = readSourceField(source, value)
            if (isNumber)
                finalArray[index] = Number(finalArray[index])
        }
    });

    return {
        result: finalArray.join(separator),
        isOnlyStatic: isOnlyStatic
    };

};

/* Map fields of the source array into a stringifed Array (source and dest are both arrays)
*/
const handleSourceFieldsToDestArray = (sourceFieldArray, source, itemsType) => {
    //let foreachIndex = []

    logger.debug({ sourceFieldArray, itemsType })
    /*if (typeof sourceFieldArray == "string" && sourceFieldArray[0] == "[")
        try {
            let parsedSourceField = JSON.parse(sourceFieldArray)
            sourceFieldArray = parsedSourceField
        }
        catch (error) {
            logger.error("Source field could not be parsed")
            logger.error(error)
        }*/

    if (Array.isArray(sourceFieldArray)) {
        var finalArray = [];
        var sourceIndexes = [];
        // If value of string array startwith "static:" it is a static string to be concatenated,
        // not the name of the source field.
        // Items are APPENDED, never written at their index: "foreach:" adds one item per element of its
        // array, so after it the indexes of the map and of the output no longer match (writing at the
        // index overwrote what "foreach:" had added).
        sourceFieldArray.forEach(function (value, index, array) {

            logger.debug({ value, index })
            // concat: first: staticPattern is not anchored, and the "static:" inside its list was taken for the item
            if (isConcat(value)) {
                // an item that is one string joined from several values; a malformed list is reported and skipped
                const joined = concatValue(value, source)
                if (joined !== undefined)
                    finalArray.push(joined)
                return
            }
            var staticMatch = value.match(staticPattern);
            if (staticMatch && staticMatch.length > 0) {
                logger.debug({ staticMatch })
                // with the type of the items ("static:1" in an array of numbers gives 1)
                finalArray.push(staticValue(value, itemsType));
            }
            else if (isForEach(value)) {
                // foreach:<array field>,toarray:<field>,<field>... -> one array per element of the array field
                const subOperator = value.match(forEachPattern)[1];
                const forEachArgument = subOperator.split(',')[0];
                const forEachBody = subOperator.split(',').slice(1).join(',');
                const toArrayMatch = forEachBody.match(toArrayPattern);
                const toArrayBodyField = toArrayMatch && forEachBody.startsWith("toarray:")
                    ? toArrayMatch[1].split(",").filter(field => field !== "")
                    : [];
                const iterated = Object.prototype.hasOwnProperty.call(source, forEachArgument) || !forEachArgument.includes('.')
                    ? source[forEachArgument]
                    : extractFromNestedField(source, forEachArgument);
                if (!forEachArgument || !toArrayBodyField.length)
                    mapExpressionIssue(value, `expected "foreach:<array field>,toarray:<field>,<field>..."`)
                else if (iterated === undefined || iterated === null)
                    mapExpressionIssue(value, `"${forEachArgument}" is not in the source`)
                else if (!Array.isArray(iterated))
                    mapExpressionIssue(value, `"${forEachArgument}" is not an array in the source`)
                else
                    finalArray = finalArray.concat(iterated.map(element => toArrayBodyField.map(field => element?.[field])))
            }
            else if (value.startsWith("toarray:"))
                mapExpressionIssue(value, `"toarray:" is only valid inside "foreach:", as "foreach:<array field>,${value}"`)
            else {

                // Plain or dotted. Never eval the map (a dotted value went into "source['...']" and could run any
                // code on the server); readSourceField also reads every level of the path (the eval split only on the
                // last dot). Converted below, with the items type of the schema.
                sourceIndexes.push(finalArray.length)
                finalArray.push(readSourceField(source, value))
            }
        });

        // the values read from the source, to the items type of the schema (static values have their own rule, the
        // arrays of "foreach:" are items of their own); one that cannot be converted: the array is not mapped
        if (['number', 'integer', 'boolean'].includes(itemsType))
            for (const index of sourceIndexes) {
                const item = finalArray[index]
                if (item === undefined || item === null)
                    continue
                const converted = convertSourceValue(item, itemsType)
                if (converted.error) {
                    mapExpressionIssue(JSON.stringify(sourceFieldArray), `item ${index + 1}: ${converted.error}, the array is not mapped`)
                    return undefined
                }
                if (!converted.missing)
                    finalArray[index] = converted.value
            }


        // print Array String as output
        logger.debug({ finalArray })
        return finalArray
    }
    else {
        //let parsed = JSON.parse(JSON.stringify(sourceFieldArray))
        try {
            logger.debug({ source, sourceFieldArray })
            if (typeof sourceFieldArray === 'string' && sourceFieldArray.startsWith("toarray:")) {
                mapExpressionIssue(sourceFieldArray, `"toarray:" is only valid inside "foreach:", as ["foreach:<array field>,${sourceFieldArray}"]`)
                return undefined
            }
            var staticMatch = sourceFieldArray.match(staticPattern);
            if (staticMatch && staticMatch.length > 0) {
                logger.debug({ staticMatch })
                // with the items type, as "static:" inside an array (it gave ["5"] on an array of numbers)
                return staticValue(sourceFieldArray, itemsType)
            }
            // one encoded string, wrapped by the caller like any single value (before: read as a source field name)
            if (isEncode(sourceFieldArray))
                return convertArrayItems(encodingHandler(sourceFieldArray, source), itemsType, sourceFieldArray)
            // A dotted key addresses a NESTED source field (e.g. "obsHR.freq"). Plain string
            // destinations already honour it via extractFromNestedField, so do the same here:
            // looking up a literal "obsHR.freq" key just yields undefined, which is how an
            // array of dotted paths ended up as [null, null, ...].
            if (typeof sourceFieldArray === 'string'
                && !Object.prototype.hasOwnProperty.call(source, sourceFieldArray)
                && sourceFieldArray.includes('.')) {
                const nested = extractFromNestedField(source, sourceFieldArray);
                if (nested !== undefined)
                    return convertArrayItems(nested, itemsType, sourceFieldArray);
            }
            if (typeof source[sourceFieldArray] == "string") {
                // a string that writes an array ("[1, 2]", from a CSV) is read as the array; any other string is the
                // value itself, not parsed (JSON.parse turned "42" into 42 even without an items type)
                var fixedField = fixBrokenJsonString1(source[sourceFieldArray])
                logger.debug({ fixedField, type: typeof fixedField, isArray: Array.isArray(fixedField) })
                return convertArrayItems(Array.isArray(fixedField) ? fixedField : source[sourceFieldArray], itemsType, sourceFieldArray)
            }
            else
                return convertArrayItems(source[sourceFieldArray], itemsType, sourceFieldArray)
        }
        catch (error) {
            logger.error(error)
            logger.error(fixedField)
            //logger.debug(source[sourceFieldArray], source[sourceFieldArray][0], source[sourceFieldArray][1])
            return source[sourceFieldArray]
        }
    }
    //return 'input["' + sourceFieldArray + '"]'
    //return 'typeof input["' + sourceFieldArray + '"] == "string" && JSON.parse(input["' + sourceFieldArray + '"]) || input["' + sourceFieldArray + '"]';
};

module.exports = {
    loadMap: loadMap,
    mapObjectToDataModel: mapObjectToDataModel
};