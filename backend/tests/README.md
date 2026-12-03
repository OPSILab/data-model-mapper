# Automated tests

Run by `node --test`, the test runner built into Node.js (`describe` / `it` / `before` / `after` from `node:test`,
`assert` from Node): no test dependencies. Node 22 or newer (glob patterns, `--test-force-exit`); CI uses Node 24.
One file at a time (`--test-concurrency=1`): the files share the test database.
A single file: `node --test --test-force-exit tests/integration/streaming.test.js`; a single test: add
`--test-name-pattern="deleteAckedParts"`.

| Command | What |
|---|---|
| `npm run test:unit` | `tests/unit`: sessions (response, MongoDB beyond 16 MB, cleanup), the SDMX-CSV / TSV reader; no server |
| `npm run test:integration` | `tests/integration`: the real mapper in a child process, a local "Eurostat" |
| `npm test` / `npm run test-mocha` | the older HTTP tests against a mapper already running (`test.js`) |

Both suites need a MongoDB and use a **dedicated database, dropped at the start**: `DMM_TEST_MONGO`, or `config.mongo`
with `_cleanup_test` / `_integration_test` appended to the database name. A database whose name does not end with
`test` is refused.

```
DMM_TEST_MONGO=mongodb://localhost:27077/DataModelMapper_integration_test npm run test:integration
```

`DMM_TEST_LOG_LEVEL=debug` shows the logs of the mapper started by the integration tests.

## Integration

- `guiStreaming.test.js`: the GUI (`frontend/.../dmm.component.ts`): `POST /api/map/transform?streamMode=true` as
  multipart, then the event stream `GET /api/report` until `close`.
- `streaming.test.js`: the Source-Connector of the Query Engine Suite (`readMappingSession`): parts, feedback,
  `deleteAckedParts`, `/reportSync`, errors; parts on the filesystem and in MongoDB. See `docs/streaming-sessions.md`.
- `orionMapping.test.js`: the Eurostat datasets Orion points to (SDMX StructureSpecific, gzip): datapoints, labels
  from the codelists, NUTS region, light / full map, parse, GenericData.
- `orionDatasets.test.js`: **every** Eurostat SDMX dataset Orion points to, cut to its first 1000 observations and
  served by a mock of the Eurostat API (the Eurostat base url of the Orion distributions replaced by the mock's): parse,
  light map of `assets/maps.js` (every dimension filled), metadata distributions. One test per dataset of
  `tests/fixtures/eurostat/orion/manifest.json`; datasets without a light map show up as skipped.
- `eurostatAsync.test.js`: the asynchronous answers of Eurostat ("queued" SOAP envelope, `/1.0/async/status`,
  `/1.0/async/data`), expired / never ready extractions, SOAP Faults (`src/utils/downloader.js`,
  `config.decodeOptions.eurostatAsync`).
- `sdmxTabular.test.js`: SDMX-CSV and TSV of Eurostat (`decodeFrom` / `sourceDataType` `sdmx-csv`, `sdmx-tsv`,
  `src/utils/decoders/sdmxTabular.js`): BD_HGNACE_R in the three formats of the same extraction must give the rows of
  `sdmx-xml`, in parse and with the light map; format declared different from the data, 404.
- `guiSdmx.test.js`: the GUI with an SDMX source (`frontend/.../dmm.service.ts` `previewSdmx`, `transform`): the
  preview reads the first part and stops the session (`GET /api/feedback?id=..&stop=true`), the transform maps the URL
  with the map and the schema of the page (`newSdmxDecode`, `mappingMode: "full"`), sdmx-xml and sdmx-tsv.
- `requestPayload.test.js`: the endpoints whose body is the payload (`POST /cleanSchema`, `/dereferenceSchema`,
  `/buildGeoJson`): nothing the auth middleware adds to the body (`config`, `pilot`, `email`, `bucketName`, `prefix`)
  comes back in the response; a field of the schema with one of those names stays.
- `staticTypes.test.js`: `static:<value>` with the type of its destination field (`src/mapHandler.js` `staticValue`):
  number / integer / boolean at top level, in nested objects and in typed arrays; a value not of that type is a type
  mismatch in the mapping report; strings unchanged.
- `helpers/`: `harness.js` (test database, mapper started from `dmmServer.js` in a temporary working folder, local
  Eurostat), `client.js` (Source-Connector client, map registration as `assets/register-light-maps.mjs`), `gui.js`.

The mapper runs with `cwd` in a temporary folder: `./output`, `./input`, `./cachedData` of the installation are never
touched. The Eurostat fixtures (`tests/fixtures/eurostat`) are a slice of NAMA_10R_3GDP, rebuilt from `cachedData/`
and `assets/` by `node tests/fixtures/eurostat/build-fixtures.js`.

The Source-Connector has an end-to-end test with this mapper, `Source-Connector/test/dmmStreaming.e2e.test.js`,
skipped unless `DMM_E2E_BACKEND` points to this folder.

## Fixtures of the Orion datasets

`tests/fixtures/eurostat/orion/` holds, per dataset, the data cut after 1000 observations (`data/<code>.xml.gz`, as
Eurostat sends it with `compressed=true`), its structure without codelists and concepts (`dataflow/<code>.xml.gz`, also
served for the metadata distribution) and the codelists of its dimensions reduced to the codes used (`codelist/`).
`orion/tsv/<code>.tsv.gz` and `orion/csv/<code>.csv.gz` (only bd_hgnace_r for now) are the same observations as
`data/<code>.xml.gz` in the TSV and SDMX-CSV of Eurostat, cut from the whole files of the same extraction
(`format=TSV`, `format=SDMX-CSV`) by
`node tests/fixtures/eurostat/build-tabular-fixtures.js <code> <file.tsv> <file.csv>`.

They are built by a script without dependencies, which stops each download at the limit:

```
node tests/fixtures/eurostat/fetch-orion-datasets.js --distributions <Orion entities.json> [--limit 1000] [--only a,b]
```

Run it from `backend/` on a machine that reaches ec.europa.eu. `--distributions`: the DistributionDCAT-AP entities as
Orion returns them (default: the fixture of the Source-Connector, 33 datasets); only those with format XML are used,
as the Source-Connector does. `--cache cachedData` reads the downloads already in `cachedData/` first (the 4 datasets in
git now come from there, 3 of them as GenericData: the next real run replaces them with the StructureSpecific of Orion).
Running it again adds or refreshes datasets and keeps the others. When Eurostat answers asynchronously the script waits
for the extraction (`--async-timeout`, minutes, default 20); a SOAP Fault or an answer without observations is reported
as FAILED and nothing is written for that dataset.
