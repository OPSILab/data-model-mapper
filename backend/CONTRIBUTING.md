# Working on the backend

Notes for whoever writes code here, Claude first of all: the things that took time to rediscover.
Checked against the code on 2026-12-17. **If the code says otherwise, the code wins**: fix this file in the same
change. No line numbers on purpose (they drift): search the function or file named.

## Where things are already documented

Read these before reverse-engineering a flow; do not repeat their content here.

| What | Where |
|---|---|
| Map syntax: `static:`, string arrays, dotted paths, objects, `encode:base64:[...]`, `encode:base64:concat:`, `foreach:` / `toarray:`, `concat:[...]`, shape of the value vs type of the field, `entitySourceId` | `README.md` §4.2 |
| Map expression errors and warnings (`"Map expression not valid"` in `res.dmm.errors`, `"Map value adapted"` in `res.dmm.warnings`) | `mapExpressionIssue`, `mapValueWarning` in `src/mapHandler.js`; tested in `tests/unit/mapOperators.test.js` |
| Index of the technical docs | `docs/README.md` |
| Streamed sessions, parts, `/report`, `/reportSync`, storage and cleanup | `docs/streaming-sessions.md` |
| Token, 401 / 403, user / bucket / group | `docs/authentication.md` |
| How maps, sources and data models are stored (and CRUD rules) | `docs/db-insert-flow.md`, `tests/integration/crud.test.js` |
| Mapping behaviours decided (and the history of how), new ones to decide | `docs/mapping-open-questions.md` |
| Test suites, what they need, how to run one file | `tests/README.md` |

## Layout

- `mapper.js`: entry point, CLI or server depending on `config.mode`.
- `src/server/api/`: `routes/router.js`, `controllers/controller.js`, `services/service.js`, `models/`,
  `middlewares/auth.js` (auth **and** per-request config, see below).
- `src/utils/process.js`: `processSource` dispatches on the source type, `processRow` maps one row.
- `src/mapHandler.js`: the mapping engine (`mapObjectToDataModel`, `objectHandler`, `handleSourceFieldsToDestArray`).
- `src/schemaHandler.js`: schema loading (`parseDataModelSchema`) and validation.
- `src/parsers/`: csv, json, geojson, excel, sdmx. `src/utils/decoders/`: sdmx, json-stat, excel, sdmx-csv / tsv.
- `src/utils/utils.js`: `sendOutput`, session files, cleanup (`checkMaximumSpaceOverflow`), string cleaning.
- `src/utils/configHandler.js`: `mergeConfig`.
- `*.sandbox.js` (in `src/` and `src/utils/decoders/`): forks and experiments, required by nothing. Do not edit them
  thinking you are fixing the live code.

## Running and verifying

- Prefer `npm run test:unit` / `npm run test:integration` (see `tests/README.md`): they start their own mapper.
- CI runs them with `config.ci.js` copied over `config.js`, and Gabriele's `config.js` differs from it (for example
  `allowExtraFields`): a test that passes here can fail there. Run them with the CI config too, without touching
  files, by preloading it in place of `config.js`: a file with
  `const p = require.resolve("<backend>/config.js"); require.cache[p] = { id: p, filename: p, loaded: true, exports: require("<backend>/config.ci.js") }`
  and `node -r ./that-file.js --test ...`.
- `npm test` (`test-non-mocha.js`) is the older suite: it needs a mapper **already running**, MongoDB and Keycloak
  (`src/utils/keycloak.js` refreshes `token.js`). Cases are `assets/tests/*.js` exporting `body`, `response` and an
  optional async `pre()` that seeds the database. Failures are written to `tests/output/` as
  `<name> - errorResponse.json` (actual) and `- expectedResponse.json`.
- A failing case is one of three things: the code, the map in the asset, or a stale expected baseline (some
  baselines come from live online data). Say which before changing anything, and never edit a baseline just to make
  a case pass.
- In the Cowork sandbox there is no MongoDB nor Keycloak, and `percocologger` (the logger, a separate package) may be
  missing from `node_modules`: stub it outside the repo and use `NODE_PATH`. Another Node version:
  `npm install node@24` in a folder under `/tmp`.
- Write probes and scratch files under `/tmp`, **never in the repo**: files created in the mounted folder cannot be
  deleted from the sandbox and are left for the user to clean. Log files are the exception: loading `src/` modules
  starts the loggers, which write in `./logs` of the cwd, and that is fine (Gabriele: it is normal when testing).
- To measure what a map expression gives, call `mapObjectToDataModel` directly with a minimal schema, after putting
  stubs in `require.cache` for `src/schemaHandler.js` (`validateSourceValue` returning `true` and keeping the object
  it receives, that is the mapped object) and `src/utils/logger.js` (it also exports `report`).
  `tests/unit/mapOperators.test.js` does the same with the real validation.
- A schema as written in an asset (`allOf` + `$ref`) must be dereferenced and its `allOf` merged first, as
  `parseDataModelSchema` does: passed raw, fields such as `location` are not in the schema and are silently skipped.
  The sandbox cannot reach smart-data-models.github.io: point the `$ref` to `dataModels/common-schema.json`.
- To compare with the code before a change, `git show HEAD:<file>` into `/tmp` (read only). The working copy has
  CRLF line endings (Windows checkout), the repo LF: use `git diff --ignore-cr-at-eol`. `/tmp` is wiped when the
  sandbox restarts.
- `frontend/node_modules` on disk can be older than `frontend/package.json`: to build, copy `frontend/` without
  `node_modules` to `/tmp`, `npm ci` there, then `NG_CACHE=false npx ng build --output-path /tmp/...`.

## Traps already paid for

- **Never `eval` / `new Function` anything that comes from a map, a source or a request.** Until 2026-12-17
  `mapHandler.js` built `"source['" + <map value> + "']"` and evaluated it (number and date-time fields, dotted items
  of arrays): any client that can send a map, guests included with `allowAnonymous`, could run code on the server.
  Read paths with `extractFromNestedField` / `readSourceField`. `tests/unit/mapOperators.test.js` ("map values are
  data, never code") guards it. Since then there is no `eval` / `new Function` / `Function.apply` left in `src/`,
  not even commented (`utils.parseFunction` and the branch through `json-mapper` went too, and that dependency).
  Gabriele's rule: no eval at all. The `*.sandbox.js` forks still have them: they are git-ignored experiments that
  nothing loads. Still generating code from client data: ajv 6, which compiles the data model schemas (they can come
  in the request); the upgrade is deferred, see `docs/mapping-open-questions.md` (I).

- **Mongoose drops `undefined` from filters.** `findOne({ name: undefined, user })` becomes `findOne({ user })` and
  matches an arbitrary document; the same for `deleteOne` and `findOneAndReplace` (checked on 8.8.1, `strict: false`
  does not help). Check the identifiers before querying (the 400 guards in `service.js`); `?.` on the input makes it
  worse, not better.
- **The per-key `catch` in `mapObjectToDataModel` logs and continues.** A TypeError in one key silently drops that
  field from the output. When a field is missing, look for a TypeError in the logs before looking at the map.
- **`parseDataModelSchema` puts the merged `allOf` in `schema.allOf[0].properties`**; `schema.properties` can be
  undefined. Look fields up in both, with `?.` (as `mapObjectToDataModel` does).
- **Per-request config** is built in `auth.js`: precedence is global config < `map.config` < body `config`. It goes
  through `JSON.parse(JSON.stringify(...))`, which turns RegExps into `{}`: that is why `regexClean` is read through
  `resolveCleanRegex` (`utils.js`). Never pass the module `config` to `mergeConfig` by reference.
- **`mergeConfig(base, incoming)`**: `incoming` wins; it **mutates both** arguments; it recurses only into plain
  objects (arrays and scalars are replaced whole); `null` / `undefined` keep the base value; the strings `"true"` /
  `"false"` become booleans and `"undefined"` unsets the key; `site` / `group` / `service` also set `idSite` /
  `idGroup` / `idService`.
- **Two `config`s in the same file.** `process.js` and `parsers/sdmx.js` require the module config at the top, but
  their functions receive the per-request config as a parameter that shadows it. Read the signature before deciding
  which one a line uses. In `mapHandler.js` the helpers do not get the parameter: `mapObjectToDataModel` stores it in
  `currentConfig`, read through `configValue(key)` (separators, `filterMatch`, `unionDelimiter`, `allowParenthesis`):
  use it for any new key, never `config.<key>` directly, or a value sent in the request is ignored.
- **Two implementations of the same mapping**: `mapObjectToDataModel` for the first level, `objectHandler` for
  nested objects (and for the items of a first-level array, one at a time). A change of behaviour goes in both, and in
  `tests/unit/mapOperators.test.js` at both levels.
- **NGSI ids without `entitySourceId`** are `<source name>-<time of the mapping>-<row>` (`utils.createSynchId`): the
  name comes from `config.idSourceName`, set per request in `service.mapData`, the time from `config.idTimestamp`,
  set at the first row on the config of the request. Both rely on `service.mapData` making a **new copy** of the
  config for each request: on the module config the time would be shared by every request. A baseline with such an
  id cannot be fixed text any more.
- **The schema of a mapping is one object shared by every row** (`processSource` loads it once): never write into
  it while mapping a row. Until 2026-12-23 no schema mode and `ignoreValidation` stored the type of each row's value
  there, and every row was read with the type of the previous one. Per-row decisions stay in local variables. (The
  validation still sets `required` / `anyOf` on it and puts back the values they had.) `ignoreValidation` only keeps
  the rows the final validation would drop: the mapping is the usual one, at both levels.
- **`staticPattern` is not anchored** (`/static:(.*)/`): `value.match(staticPattern)` also matches a "static:" in
  the middle of a value. Where operators can contain one (`concat:[..."static:-"...]`), check them before the static
  match, as the loops of `handleSourceFieldsArray` and `handleSourceFieldsToDestArray` do; `isStatic` is anchored.
- **Falsy is not absent.** `""`, `0` and `false` are valid mapped values (`removeUndefined` keeps them). Test
  `=== undefined` / `== null`, not truthiness.
- **`?.` guards only `null` / `undefined`**, not a wrong type: `true?.toLowerCase()` still throws.
- **Streams:** an `await` inside `.on('data')` does not delay `.on('end')`. Collect the promises and
  `await Promise.all(...)` in the end handler (the parsers do).
- **`require` caches.** A file rewritten at runtime and loaded with `require` (`token.js`) keeps its old value for
  everyone who required it: `keycloak.updateJWT` drops the cache entry, with an absolute path because
  `require.resolve` resolves from the module's folder while `fs` resolves from the cwd.
- **grep shows commented-out code as if it were live** (for example the `/* temporary disabled endpoints` block in
  `router.js`). Read the surroundings of a match before concluding anything.
- **Output layout depends on the flow, not on the size:** sdmx / json-stat always write `output/<id>/N.json`;
  csv / json / geojson keep the rows inline in `output/output<id>.json`. So "no folder" does not mean "orphan
  session" (`sessionIsSelfContained` in `utils.js`).

## Deliberate, not bugs

- `streamMode`: `POST /api/map/transform?streamMode=true` answers `{ id }` at once, before mapping; the client
  then follows the session (`GET /api/report`, `/reportSync`, `/output`).
- `mappingMode: "light"` (sdmx) maps with `assets/maps.js` and skips `processRow`, for speed: the "validated"
  counters stay at 0 and the report shows every object as not validated.
- A map can exist without a source: the source is dynamic, the map is reusable. `/api/parse` runs only the parser,
  without the mapping engine.
- Keys of the map that are not in the schema are not mapped (logged at info level).
- No unique index on map name / description: maps are inserted by hand from the GUI.

## Working with Gabriele

- He writes in Italian; code comments and docs are in English (`db-insert-flow.md` and
  `mapping-open-questions.md` are older, in Italian).
- Do not dig through git history to find the commit that broke something unless he asks.
- Run it before asserting it: a small script with the old and the new behaviour side by side settles most questions.
- Small, local fixes: go ahead and report them. Changes to an interface (the signature of the assets' `pre()`, an
  endpoint, a config key) or to an undecided mapping behaviour: explain the options first.
- He omits braces when they are not needed and relies on indentation: do not propose brace or style changes.
- For mapping behaviours still open, do not write tests that would certify the current output: add the case to
  `docs/mapping-open-questions.md` instead.
- What he decided for map values that do not fit their field: a value that can be adapted is kept, with a warning in
  the report and in the logs (a scalar on an array field is wrapped); one that cannot is not mapped, with an error in
  the report (an array of fields on a number, an object on a string, a malformed `foreach:`). Never silently.
  Lossless, common conversions need no warning (a number on a string field). Never invent a value: a missing source
  field is not mapped, it does not become `false` or `0`. The conversions of source values to the type of the field,
  dates included (ISO 8601, RFC 2822, milliseconds; UTC without a zone), live in `convertSourceValue` /
  `parseSourceDate` / `convertArrayItems` in `mapHandler.js`: use them, do not add another conversion.
