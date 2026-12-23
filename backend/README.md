# SynchroniCity - Data Model Mapper

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL%20v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)

# Table of Contents
1. [Introduction](#introduction)
2. [Installation](#installation)
3. [Configuration](#configuration)
4. [Mapping Guide](#mapping)
5. [Logging](#logging)
6. [License](#license)

Technical documentation (streamed sessions, authentication, database flows): [docs/README.md](docs/README.md)

--------------------

<a name="introduction"></a>

# 1. Introduction

The Data Model Mapper tool enables to convert several file types (e.g. CSV, Json, GeoJson) to the different [Data Models](https://gitlab.com/synchronicity-iot/synchronicity-data-models) defined in the [SynchroniCity Project](https://synchronicity-iot.eu/). 
The files in input can contain either rows, JSON objects or GeoJson Features, each of them representing an object to be mapped to an NGSI entity, according to the selected Data Model.

In particular, it performs following steps:

1) **Parsing:**
    - Parse input file, by converting it into a row/object stream.
2) **Streaming:**
    - Each row/object coming from the stream is converted to an intermediate object.
3) **Mapping:** 
    - By using the input JSON Map, convert the intermediate object to an NGSI entity, according to a specific target Data Model.
4) **Validation and report:**
    - Validate resulting object against the JSON schema corresponding to a target Data Model. It leverages [AJV JSON Schema Validator](https://github.com/epoberezkin/ajv).
    - Produce a report file with validated and unvalidated objects.
* **Writing: Orion CB or File**
    - Validated objects are sent to the configured [Orion Context Broker](https://fiware-orion.readthedocs.io/en/master/) and/or to a local file.

The tool is developed in [Node.js](https://nodejs.org) and can be started as a command line tool and as a REST server

--------------------
<a name="installation"></a>

## 2. Installation

### Prerequisites

The tool requires [NodeJS](https://nodejs.org/it/) version >= 8.11 to be installed.

### Tool Installation

Go to the root folder and type following command:

```
npm install
```

After configuring the tool correctly (conf file or cli arguments), start with:

```
node mapper
```

If you want to start the automated tests run:

```
npm test
```

> If you have selected the Command Line mode append to the previous command the appropriate arguments (as described in  [**Configuration**](#configuration) section). 

--------------------

<a name="configuration"></a>

## 3. Configuration

The configuration of the Data Model Mapper consists of the following steps:
* [**Application**](#conf-application) (optional, left intact to use defaults)
* [**Input**](#conf-input) (mandatory)
* [**ID Pattern**](#conf-id) (mandatory)
* [**Rows Range**](#conf-rows) (optional)
* [**Writers**](#conf-writers) (mandatory)
 

> **`IMPORTANT`** The tool takes its default configuration from the `config.js` file, but some parameters in configuration file (config.js) will be overriden if the corresponding parameters are provided as Command Line arguments or in the HTTP request, depending on which running mode was selected for the tool.

--------------------

<a name="conf-application" />

### 3.1 Configuration - Application 

The global setup is defined in the `config.js` file
* Rename the `config.template.js` file to `config.js` and modify accordingly to the following options:

  + **``env``**: the execution environment. Accepted values are:
    - **`debug`**: the logs are written in the **``/logs``** folder. 
    - **`production`**: the logs are displayed in the console output.

  + **``mode``**: the execution mode. Accepted values are:
    - **`server`**: requests are accepted via HTTP. 
    - **`commandLine`**: you must append the arguments via command line.

  + **``logLevel``**: logging level for [WINSTON](https://www.npmjs.com/package/winston). Valid values are the followings:
    - **``error, warn, info, verbose, debug, trace``**

  + **``httpPort``**: PORT where the application will listen if ran in server mode.

  + **``debugger``**: enable an alternate version of logger.
    - **``true,false``**

  + **``NGSI_entity``**: enable or disable ngsi entity source.
    - **``true,false``**

  + **``ignoreValidation``**: ignore or not validation errors: a row that does not validate against the Data Model is kept instead of being dropped. The mapping itself is the usual one (conversions to the types of the schema, errors and warnings in the mapping report), at the first level and inside objects; keys of the map that are not in the schema are mapped too.
    - **``true,false``**

  + **``sourceDataPath``**: source data path.

  + **``mapPath``**: map data path.

  + **``mongo``**: mongo url.

  + **``stringArraySeparator``**: the separator of the values of a **String Array** in the map (see 4.2), default `""` (no separator). It can also be sent in the `config` of the request. The parts of the id (`entitySourceId` mapped to an array) are joined by **``idSeparator``** instead.

  + **``writers``**: The names of Writers, the handlers for writing the resulting mapped NGSI entities to different outputs. Accepted values (one or more) are:
    - **`orionWriter`**: To write NGSI entities **directly** to a specified **Orion Context Broker**.
    - **`fileWriter`**: To write NGSI entities **locally** to a specified file.

--------------------

<a name="conf-input" />

### 3.2 Configuration - Input

* In order to perform the mapping process, the tool takes **three** inputs:
  1) **`Source`**: The path of the **source file** containing data to be mapped (CSV, JSON or GeoJson).
  2) **`Map`**, specifying the mapping between source fields and destrination fields. It is a **JSON** , where the key-value pairs represent the mapping for each row contained in the source file.
  3) **`Target Data Model`**: the name of the **target SynchroniCity Data Model**.

These three inputs, can be specified either in the **`config.js`** file, as CLI arguments or in the HTTP request (depending on running mode). Following sections describe each option.

#### 3.2.1 Inputs configuration in config file

In order to set Input configuration as config file parameters, modify the following fields of the `config.js` file:

* **``sourceDataPath``** : The path of the source file. If it is a Windows path, it **MUST** be with double backslashes (e.g. **C:\\\Users\\\\....**).
* **``mapPath``**: The path of JSON Map, **MUST** be with `.json` extension. (See following [Mapping Guide](#mapping) section)
* **``targetDataModel``**: The name of target **Data Model** (must match with those contained in the **/dataModels** folder).

**Example:**

```
sourceDataPath: "path/to/sourcefile.csv"
```

#### 3.2.2 Inputs configuration as CLI arguments

In order to use inputs configuration as CLI arguments, append following arguments to the `node mapper` command:

* ``-s, --sourceDataPath``
* ``-m, --mapPath``
* ``-d, --targetDataModel``

**Example:**

```
node mapper -s "path/to/sourcefile.csv" -m "path/to/mapFile.json -d "WeatherObserved"
```

> **`Note`** Previous CLI arguments, if provided, will **override** the default ones specified in `config.js` file.

Do not use npm start at the moment.

#### 3.2.3 Inputs configuration in the body of HTTP request

In order to use data model mapper as server mode, you must set the mode in config.js as server and run node mapper. 

You can send a request at <host-url>:<port>/api/map with these parameters in body :

* **``sourceDataType``**: the type of the source data to convert: `csv`, `json`, `geojson`, `xlsx` / `xls` / `excel` (an Excel file, see [Source Input File](#41-source-input-file)), the SDMX ones (`sdmx-xml`, `sdmx-csv`, `sdmx-tsv`).
* **``sourceDataIn``**: the path of the source data to convert. Has priority over **``sourceData``**, **``sourceDataID``**, and **``sourceDataURL``**.
* **``sourceDataURL``**: the URL of the source data to convert. Has priority over **``sourceData``** and **``sourceDataID``**.
* **``sourceDataID``**: the Mongo document ID of the source data to convert. Has priority over **``sourceData``**.

  Sources and data models are saved with `POST /api/source` and `POST /api/dataModel`: with `mapRef` they belong to that mapper record (deleted with it, one per record), without it they are **standalone** (versions, a source for several records: their name is unique, they are kept when the records using them are deleted). `PUT /api/source` and `PUT /api/dataModel` modify the one of `mapRef`, or by `_id` any one: they answer with the record saved and `usedBy`, the mapper records the change applies to (`[{ _id, name }]`), and log a warning when they are more than one. `PUT /api/map/source` `{ mapRef, sourceDataID }` and `PUT /api/map/dataModel` `{ mapRef, dataModelID }` make a mapper record use one (in place of its data inline, url, file). A mapper record that uses another source / data model, or none (`PUT /api/map` with another `sourceDataID` / `dataModelID` or without), releases what it used: it passes to another record using it, or becomes standalone. A source / data model is deleted (`DELETE`) only when no mapper record uses it.
* **``sourceData``**: the source data to convert, if no sourceDataIn, no sourceDataID and no sourceDataURL are specified in their field.
* **``mapPathIn``**: the path of the mapping file. Has priority over **``mapData``** and **``mapDataID``**.
* **``mapDataID``**: the Mongo document ID of the mapping file. Has priority over **``mapData``**.
* **``mapData``**: the mapping file, if no mapPathIn and mapDataID are specified in their field.
* **``dataModelIn``**: the name of the target data model (inside the Data Model folder) to compare with the output for validation. Has priority over  **``dataModel``**
* **``dataModelID``**: the Mongo document ID of the target data model to compare with the output for validation. Has priority over **``dataModel``**
* **``dataModel``**: the data model to compare with the output for validation, if no dataModelIn and dataModelID are specified in their field.
* **``config``**: an object containing the configuration file's keys-values pairs that need to be overwritten just for the specified request. 

**Example:**

```
{
    "sourceDataIn": "5. ServiceModel.csv", 
    "mapPathIn": "5. ServiceModelMap.json", 
    "dataModelIn": "ServiceModel",
    "config": {
      "csvDelimiter": ";",
      "NGSI_entity" : false
    }
}
```

<a name="conf-id"/>

### 3.3 Configuration - Id Pattern

Following configurations are relative to fields that will compose the generated IDs of mapped entities, according to the SynchroniCity’s Entity ID Recommendation.

> **`Note`** Id Pattern fields can be specified either in the **`config.js`** file, as CLI arguments or in the HTTP request (depending on running mode).

#### 3.3.1 Id Pattern  configuration in config file

In order to set Id Pattern configuration as config file parameters, modify the following fields of the `config.js` file:

* **``site``**: can represent a RZ, City or area that includes several different IoT deployments, services or apps (e.g., Porto, Milano, Santander, Aarhus, Andorra …).
* **``service``**: represents a smart city service/application domain for example parking, garbage, environmental etc.
* **``group``**: This could be optional. The group part can be used for grouping assets under the same service and/or provider (so it can be used to identify different IoT providers). It is responsibility of OS sites to maintain proper group keys.

The Entity Name (last part of ID pattern), is generated either automatically or by specifying it in the dedicated field **`entitySourceId`** of the JSON Map, as described in the Mapping Guide section.

#### 3.3.2 Id pattern configuration as CLI arguments

In order to use inputs configuration as CLI arguments, append following arguments to the `node mapper` command:

* **``--si, --site``**
* **``--se, --service``**
* **``--gr, --group``**

> **`Note`** Previous CLI arguments, if provided, will **override** the default ones specified in `config.js` file.

#### 3.3.3 Id pattern configuration in the HTTP request

Soon available

<a name="conf-rows" />

### 3.4 Configuration - Rows Range

Following configuration are relative to the rows range (start, end) of the input file that will be mapped. It is useful when you want to map only a part of the input file; in case of huge files, it is **recommended** (in order to easily inspect mapping and writing reports), to use a **"paginated mapping"**, where consecutive and relatively small (2000/5000) rows ranges of the input file are used.

> **`Note`** Rows range can be specified either in the **`config.js`** file, as CLI arguments or in the HTTP request (depending on running mode).

#### 3.4.1 Rows Range configuration in config file

In order to set Rows Range configuration as config file parameters, modify the following fields of the `config.js` file:

* **``rowStart``**: Row of the input file from which the mapper will start to map objects (Allowed values are integers >= 0).
* **``rowEnd``** : Last Row of the input file that will be mapped (Allowed values are integers > 0 or `Infinity` value, indicating "until the end of file").

#### 3.4.2 Rows Range configuration as CLI arguments

In order to use Row Range configuration as CLI arguments, append following arguments to the `node mapper` command:

* **``--rs, --rowStart``**
* **``--re, --rowEnd``**

> **`Note`**. Previous Command Line arguments, if provided, will **override** the default ones specified in `config.js` file.

#### 3.4.3 Rows Range configuration in the HTTP request

Soon available

<a name="conf-writers" />

### 3.5 Configuration - Writers

The Writers handlers are responsible of writing the resulting mapped NGSI entities to different outputs.
The current available writers are:
  + **`orionWriter`**: To write NGSI entities **directly** to a specified **Orion Context Broker**.
  + **`fileWriter`**: To write NGSI entities **locally** to a specified file.

#### 3.5.1 Configuration - Orion Writer

The Orion Writer will try to create a new entity, by sending a **POST** to ` ` /v2/entities `  ` endpoint of the provided Context Broker URL. In case of already existing entity, unless the ` skipExisting ` parameter is set to ` true ` , it tries to update the entity, by sending a POST to `  ` /v2/entities/{existingId}/attrs ` ` endpoint.
It is able also to send requests **behind an HTTP proxy** (see below).

> **`Note`** Orion Writer **URL** can be specified either in the **`config.js`** file, as CLI arguments or in the HTTP request (depending on running mode).

##### Orion configuration in configuration file

Modify the following properties in ` ` config.orionWriter `  ` object contained in the `  ` config.js ` ` file:

* **`orionUrl`**: The Base URL (without /v2...), of the Orion Context Broker where to write.
* **`enableProxy`**: (`true|false`) Enables the write to send requests through a proxy.
* **`proxy`**: Proxy URL in the form `http://user:pwd@proxyHost:proxyPort` .
* **`skipExisting`**: (`true|false`) Skip mapped entities (same ID) already existing in the CB, otherwise try to update them

To send entities to a secured Context Broker, modify following properties:

* **`orionAuthHeaderName`** : The name of Authentication Header (e.g. **"Authorization"**).
* **`orionAuthToken`**: : The value of Authentication Header (e.g **Bearer XXXX** ).

##### Orion configuration as CLI arguments

In order to use Orion Writer configuration as CLI arguments, when launching the tool with ` ` node mapper ` ` command, append following argument:

* **`-u, --orionUrl`**: The Base Url (without /v2…), of Orion Context Broker.

> **`Note`** Previous Command Line arguments, if provided, will **override** the default ones specified in `config.js` file.

#### Orion configuration in the HTTP request

Soon available

#### 3.5.2 Configuration - File Writer

The File Writer will write each mapped NGSI Object inside a JSON Array, stored locally in a file. It is useful when the tool is used in Command Line mode. 
In the Server Mode the output JSON will be sent in the body of the HTTP response.

##### File Writer configuration in configuration file

Modify the following properties in ` ` config.fileWriter `  ` object contained in the `  ` config.js ` ` file:
* **`filePath`**: The full path, icnluding the extension of where to store locally the resulting file.
* **`addBlankLine`**: (`true|false`) Put a carriage return between resulting objects in the file.

##### File Writer configuration as CLI arguments

In order to use File Writer configuration as CLI arguments, when launching the tool with ` ` node mapper ` ` command, append following argument:

* **`-f, --outFilePath`**: The full path, icnluding the extension of where to store locally the resulting file.

> **`Note`** Previous Command Line arguments, if provided, will **override** the default ones specified in `config.js` file.

#### File Writer configuration in the HTTP request

Soon available

--------------------
<a name="mapping"></a>

### 3.6 Configuration - Login

`authConfig` in `config.js`: with `disableAuth: true` there is no login, every request is the user `shared`. With the login enabled (Keycloak tokens, `Authorization: Bearer`), each user sees his own mapper records, sources and data models and the shared ones (user `shared`), and modifies / deletes only his own: a shared record is read only (403), a copy of his own can be saved (by name he gets his own first). A user shares his sources / data models with the other users with `PUT /api/source/share` and `PUT /api/dataModel/share` `{ _id, shared: true | false }` (`sharedWithUsers`): they see them and use them in their mapper records, read only; not shared any more only when no mapper record of another user uses them. The lists say which records are of the user (`own`). The transforms and the parses read only the records of the user and the shared ones, also by id (`mapID`, `sourceDataID`, `dataModelID`). A request without a token is a 401. With also **`allowAnonymous: true`** a request without a token is a **guest**: it sees the records of the user `shared` only, saves / modifies / deletes nothing (401) and can transform and parse (the result in the answer only: the writers are off), use the previews and the schema tools. A token that is not valid is still a 401. The GUI does the same with `system.auth.allowAnonymous: "true"` in its `config.json`: it opens without login, read only, and the login is the button in the header.

# 4. Mapping Guide

This section describes, with examples, how to compile the JSON Map file, whose path must be specified as input configuration, as described in [Inputs Configuration](#conf-input) section.

## 4.1 Source Input File

> **`IMPORTANT`** The source file must be **`CSV`**, **`Json`**, **`GeoJson`** or **`Excel`** (.xlsx, .xls), and the text ones **MUST BE** in **`UTF8`** encoding. If the source file has another encoding (e.g. ANSI), please first convert it to UTF8 encoding (e.g. by using conversion with NotePad++).

Depending on input source type, the tool behaves accordingly:
* **CSV**
    The tool extracts the columns from the first row, and for each next row creates an intermediate data object (JSON), where each key-value field will have the CSV column as key and the specific CSV row value as value. In this way, every intermediate object coming from a CSV row will be mapped in a NGSI entity.

    **`IMPORTANT`** If the value is an array it should be wrapped with []. There is also the possibility to put objects inside array.

* **Excel** (`sourceDataType` `xlsx`, `xls` or `excel`, or a file / url with one of those extensions)
    Treated as a CSV: the first row of the sheet gives the names of the columns, every other row becomes an intermediate object `{ column: value }`, mapped the same way. The sheet is chosen in the map with the key **`_sheet_name_from_excel`** (exact name, else ignoring case and spaces at the ends; the first sheet without it); it is not a field of the output. A sheet that does not exist is a 400 listing the sheets of the file.

    ```
    { "name": "Nome", "population": "Abitanti", "_sheet_name_from_excel": "Foglio 1" }
    ```

    The values keep the type of the cell (numbers, booleans, text); the dates become ISO 8601 strings in UTC (Excel dates have no time zone: 31/01/2024 is `2024-01-31T00:00:00.000Z`); formulas give the value computed when the file was saved; empty cells are fields not there, empty rows are skipped. A column whose name has a dot (`n. civico`) is that column, not a nested path. In the body of a request the file goes in `sourceData` as base64 (also as a `data:` URL); `sourceDataURL`, `sourceDataID` (a source saved with POST /source, its content in base64) and `sourceDataIn` work as for the other types. A CSV sent as Excel is a 400.

    `POST /api/excel/preview` gives, for the GUI, the sheets of a file, the columns and the first rows of one of them: body `{ sourceData | sourceDataURL | sourceDataID, sheet, rows }`, answer `{ sheets, sheet, columns, rows, total }`.

    **`NOTE`** The library is SheetJS: use the version of its CDN (`npm install https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz`); the 0.18.5 of the npm registry has known vulnerabilities (CVE-2023-30533, CVE-2024-22363), relevant now that the files come from the users.

* **JSON**
        The input file (unless it contains just one object) must be already in the "intermediate" form, that is a **JSON Array**, where each object contains key-value fields to be mapped directly to a NGSI entity.

* **GeoJSON**
    The file must be a **Feature Collection**. So, the file must be in the form:

     

```
      {
       "type": "FeatureCollection",
       "features": [
          {
             "type": "Feature",
             "geometry": {...},
             "properties": {...}
          },
          ........
       ]}

```

## 4.2 Mapping

The tool needs the Mapping JSON, in order to know how to map each source field of the parsed row/object in the destination fields. The map **MUST** be a **well formed JSON** and have `.json` extension.

### What is the Map?

The Map consists of a JSON, that is a collection of ** `KEY` - `VALUE` pairs**, where, for each pair:

* the **`KEY`** is the **DESTINATION** field, belonging to a target Data Model (e.g. *address* or *totalSlotNumber* for *BikeHireDockingStation*).

* the **`VALUE`** is the **selector** that represents the **SOURCE** field/column, belonging to the source object/row.

* If the **`KEY`** has the reserved name **`entitySourceId`**, its **`VALUE`** will represent the source field from which the **EntityName** part of ID will be taken, according to SynchroniCity Entity ID Recommendation (See [Id Pattern Configuration](##conf-id) section).
  

> **`EXAMPLE`** - ** `KEY` - `VALUE` pair** 

  

```
  { ...
  
  "totalSlotNumber" : "sourceFieldName"
//   KEY            |    VALUE 
// DESTINATION      |    SOURCE          

  ... }

```

> **`NOTE`** the **SOURCE** value (whose field is represented in the example by the `VALUE` **"sourceFieldName"**) will be mapped to the **DESTINATION** field (represented by the `KEY` **"totalSlotNumber"**)

#### Which value types from the source fields are supported?

The **`VALUE`** of a mapping  ** `KEY` - `VALUE` pair** is the **SOURCE** field name. The values, grabbed from these source fields/columns represented by the **`VALUE`** selectors, can have one of the following types:
* **Single value**: String, Number, Array or Boolean
* **Multiple value**: A String, Number or Boolean array
* **Nested value**: A String, Number or Boolean in a field nested inside an object (if source input is CSV, nested values are supported only in objects inside an array)

Depending on the types of source and destination fields, the **`VALUE`** selector of the mapping pair can be one of the followings:

1) **String**:  
   - The **SOURCE** field has a simple (String, Number or Boolean) value, example:

     

```
     //NOTE. This is the SOURCE file, not the mapping pair.
     "sourceFieldName": "15"

```

- The relative **KEY-VALUE PAIR**  will be:
         

```
         "totalSlotNumber" : "sourceFieldName"
```

- The **result** of the mapping will be:
         

```
         "totalSlotNumber" : 15

```

----------------------

     

   - The **SOURCE** field is a "**nested field**", and MUST be specified in the **`VALUE`** selector with dot notation (specifically used in case of **JSON/GeoJson** inputs, as the following), example:

      

```
      //Note that this is the SOURCE file, not the mapping pair.
      "sourceAddress":{
               "sourceStreetName" : "Example Avenue"
      }
```

- The relative **`KEY`-`VALUE` pair**  will be:
        

```
        "destinationStreetName" : "sourceAddress.sourceStreetName"
```

       

- The **result** of the mapping will be:
        

```
        "destinationStreetName" : "Example Avenue"
```

----------------------

- If you want as value of the **DESTINATION** field a specific **"static"** value instead of the one coming from a **SOURCE** field, the **`VALUE`** selector must be specified as **`static:`** (e.g. **`static: something`**), the following substring (**`something`**), will represent the **ACTUAL VALUE** of the resulting field. This is a way for specifying custom values that are not present as field values in the **SOURCE** object/row.
  The value takes the type of the **DESTINATION** field in the schema: for a `number` or `integer` field **`static:42`** gives the number `42`, for a `boolean` field **`static:true`** / **`static:false`** give `true` / `false` (in any case); the same for the items of an array of numbers or booleans. A value that is not of that type (e.g. **`static:abc`** for a number, **`static:7.5`** for an integer) is not mapped and the mapping report shows the type mismatch.

2) **String Array**: If the **`VALUE`** selector is a string array, each string represents a **SOURCE** field (or the actual value if in the **`static:`** form). Their values will be concatenated, joined by the **`stringArraySeparator`** of the configuration (default `""`, no separator: `["street", "number"]` gives `"Example Avenue12"`; with `" "` it gives `"Example Avenue 12"`), and mapped to the corresponding **DESTINATION** field (represented  by the **`KEY`** in the mapping pair). The **DESTINATION** field must be a string: on a number or integer field an array of fields is not mapped and is reported in the errors of the mapping report, since concatenating numbers is almost always a mistake in the map. On an array field, and in no schema mode where fields have no type, each value is an item of an array instead (see below): to get one string there too, use **`concat:`** (point 8).
3) **Object**:  One or more source fields will be mapped to a structured/nested **DESTINATION** field. In this case, we have a ** `KEY` - `OBJECT` pair**, where each **`SUBKEY`** has its own **`VALUE`**, example:
   

```
   "destinationAddress" : {
       "destinationStreetName" : "sourceStreetName"
    }
```

or if also the **SOURCE** field is a "**nested field**" (as previous case, MUST use dot notation):

      

```
   "destinationAddress" : {
       "destinationStreetName" : "sourceAddress.sourceStreetName"
    }
```

- The **result** of the mapping will be:

      

```
      "destinationAddress" : {
           "destinationStreetName" : "Example Avenue"
      }
```   
4) **Encoded value**: **`encode:base64:`** followed by a JSON array of **SOURCE** fields and/or **`static:`** values. Their values are concatenated, with no separator, and the result is encoded in base64. The **DESTINATION** field must be a string. The items are written quoted, as a JSON array (this is the form the map editor of the GUI writes with the "base64" encode option), example:

```
   //SOURCE
   "name": "Racks",
   "code": "12"

   //KEY-VALUE pair
   "destinationCode" : "encode:base64:[\"name\",\"static:-\",\"code\"]"

   //result: base64 of "Racks-12"
   "destinationCode" : "UmFja3MtMTI="
```

   To encode **all** the fields of the source instead of a list, use **`encode:base64:concat:<separator>`**: every string, number and boolean field of the **SOURCE** row, in the order of the source, joined by the separator (empty for none). Objects and arrays are skipped. With the **SOURCE** above, **`"encode:base64:concat:-"`** gives the base64 of `"Racks-12"`. In the map editor of the GUI this is the encode option "base64 of all the fields".

5) **Array of arrays from a source array (`foreach:`)**: for a **DESTINATION** field of type array, **`foreach:<array field>,toarray:<field>,<field>...`** takes the **SOURCE** array named after `foreach:` and, for each of its elements, builds an array with the values of the listed fields of that element. It is written as an item of the **`VALUE`** array (the map editor of the GUI writes it this way with the "foreach" input), and works at the first level as well as inside an object. The array field can be a nested field, with dot notation. Example:

```
   //SOURCE
   "points": [ { "lon": 9.18, "lat": 45.46 }, { "lon": 9.19, "lat": 45.47 } ]

   //KEY-VALUE pair
   "coordinates" : ["foreach:points,toarray:lon,lat"]

   //result
   "coordinates" : [ [9.18, 45.46], [9.19, 45.47] ]
```

   Other items of the same **`VALUE`** array are added in order, so **`["static:start", "foreach:points,toarray:lon,lat"]`** gives `["start", [9.18, 45.46], [9.19, 45.47]]`. **`toarray:`** is only valid inside **`foreach:`**. An expression that cannot be applied (no `toarray:` part, a field that is not in the source or is not an array, a **DESTINATION** field that is not an array) maps nothing for that item and is reported in the errors of the mapping report (`"Map expression not valid"`, listed when `report.errorsDetails` is on in the configuration).

6) **Shape of the `VALUE` and type of the DESTINATION field**:
   - **Array** field: a String Array gives one item per value (**`["street", "static:x"]`** gives `["Example Avenue", "x"]`); a **SOURCE** field that is already an array is copied as it is; a **SOURCE** field (or a dotted path) with a single value is wrapped in an array (**`"tags": "street"`** gives `["Example Avenue"]`), and a warning in the mapping report says so (`"Map value adapted"`, in the `warnings` of the report details, listed when `report.errorsDetails` is on; it is also logged).
   - Dotted paths work on every type of field (string, number, integer, boolean, date-time, array, object), at the first level and inside objects.
   - An **object** in the map on a string, number, integer or boolean field, an array of fields on a number, integer or boolean field, and **`encode:`** on a number, integer, boolean or date-time field are not mapped and are reported in the errors of the mapping report. On an array field, an object of the map or an encoded string is wrapped in an array, with the warning above.

7) **Source values and type of the DESTINATION field**: the value read from the **SOURCE** is converted to the type of the field when it can be, the same at the first level, inside objects and for the items of an array whose schema declares the items type (`items: { type: "number" }`); without an items type the items stay as in the source.
   - **string**: numbers and booleans become strings (`42` gives `"42"`); `""` is a value and stays.
   - **number** / **integer**: numbers, and strings of a number (`"42"`); an integer field takes whole numbers only.
   - **boolean**: `true` / `false`, `"true"` / `"false"` in any case, `"1"` / `"0"`, `1` / `0`.
   - **date-time** (string with `format: "date-time"`): ISO 8601 (`2024-01-02`, `2024-01-02T10:00:00Z`, `2024-01-02 10:00`, with or without an offset such as `+01:00`), RFC 2822 (`Tue, 02 Jan 2024 10:00:00 GMT`), or milliseconds since 1970, as a number or as a string of digits. A date without a time zone is read as **UTC**. Other formats, such as `02/01/2024`, are not accepted. A String Array on a date-time field is joined first, so a date and a time in two columns can be mapped together.
   - A field missing in the source, or `""` on a non-string field, is simply not mapped (no `false` or `0` is invented).
   - A value that cannot be converted (`"abc"` on a number, `"yes"` on a boolean, a date in another format) is not mapped and is reported in the errors of the mapping report. In an array with an items type, one item that cannot be converted leaves the whole array unmapped, so that the positions of the other items do not change.
   - **`static:`** values keep their own rule (see 1): a value not of the type of the field stays the string, and the validation reports the type mismatch.

8) **Concatenation, always as a string**: **`concat:`** followed by a JSON list of **SOURCE** fields (also with dot notation) and **`static:`** values: their values joined by **`stringArraySeparator`**, like a String Array, but always as one string, also on an array field (the string is wrapped in an array, with the warning of point 6) and in no schema mode. The list is JSON, so a comma inside a value is not ambiguous. On a date-time field the joined text is read as a date (point 7); on a number, integer or boolean field `concat:` is not mapped and is reported in the errors of the mapping report. It can also be the `entitySourceId`, or an item of an array. In the map editor of the GUI it is the "concat" input. Example:

```
   //SOURCE
   "street": "Example Avenue",
   "number": "12"

   //KEY-VALUE pair
   "label" : "concat:[\"street\", \"static:, \", \"number\"]"

   //result (stringArraySeparator "")
   "label" : "Example Avenue, 12"
```

> **`Note`** Following examples omit mandatory fields for mapped NGSI entities, such as **"id"** and **"type"**. These are automatically included by the tool.

------------------------------------

### 4.2.1 Mapping Examples

#### CSV Example

We have as input a **CSV** file, representing Bike Sharing stations. We want to map each CSV row to an entity of the target Data Model **BikeHireDockingStation**.

The first row contains the columns definitions:

```

Location; Area; SubArea; Name; AvailableSlots; TotalSlots; 
 

```

The second line, the first one representing a mappable source object is:

```

Alemagna Avenue; Museum; Triennale di Milano; 10; 40; 

```

The resulting **Map**, according to the target Data Model, will be:

```

{
   "address": {

      "streetAddress": "Location"

   }, 
   "areaServed": "Area", 
   "totalSlotNumber": "TotalSlots"
}

```

Note that the "address" destination field, is a structured object, containing the **DESTINATION** field *streetAddress*, which is mapped to the **SOURCE** field *Location*. So the corresponding value *"Alemagna Avenue"* will be mapped as the value of the *streetAddress*.
The resulting object will be:

```

{
   "address": {

      "streetAddress": "Alemagna Avenue"

   }, 
   "areaServed": "Museum", 
   "totalSlotNumber": 40
}

```

**Alternatively**, we would instead concatenate both *Area* and *SubArea* **SOURCE** fields to the **DESTINATION** *areaServed* field. In that case the **Map** will be:

```

{
   "address": {

      "streetAddress": "Location"

   }, 
   "areaServed": [

      "Area",
      "SubArea"

   ], 
   "totalSlotNumber": "TotalSlots"
}
 

```

The resulting object will be:

```

{
   "address": {

      "streetAddress": "Alemagna Avenue"

   }, 
   "areaServed": "Museum - Triennale di Milano", 
   "totalSlotNumber": 40
}
 

```
 
Finally, if we want to specify DIRECTLY a **static** custom value for a resulting mapped field, the **`VALUE`** selector of the **`KEY`- `VALUE`** mapping pair will have the **`static:` prefix**.
The **Map** will be:

```

{
   "address": {

      "streetAddress": "Location"

   }, 
   "areaServed": [

      "Area",
      "SubArea"

   ], 
   "totalSlotNumber": "TotalSlots", 
   "name": [

      "static:Racks - ",
      "Location"

   ]
}

```

In this case we are concatenating, for target "**name**" field, two values:
1) **"Rastrelliere "** literally
2) The value contained in the source field **"Location"**

The resulting object will be:
```

{
   "address": {

      "streetAddress": "Alemagna Avenue"

   }, 
   "areaServed": "Museum - Triennale di Milano", 
   "totalSlotNumber": 40, 
   "name": "Racks - Alemagna Avenue"
}

```
---------------------

If a field is an array and we have this first line in the CSV :

```

Array 1; ...

```

the second line should be 

```

[value at index 0, value at index 1, value at index 2, ...]; ...

```

If the values are objects, it can be conflicts with the " used to wrap values of each field of the CSV file if we use " to 
wrap the fields and the values of the objects inside the arrays. You can just omit it.

For example :

```

Field Name 1; Field Name 2; ...
[{Field 1 : Value 1, Field 2 : Value 2}, {Field 1b : Value 1b, Field 2b : Value 2b}, ...]; Value 2; ...

```

If you want to insert the [ symbol at the beginning of a string, you must add a space line " " before, otherwise the value will be converted to an array even if it is a string in the data model. For this purpose, you can set the deleteEmptySpaceAtBeginning = true field in config.js if you do not want to see the empty space at beginning.

For example, the output of : 

```

Field Name
 [Value]
 

```

Will be 

```

[
   {

      "Field Name" : "[Value]"

   }
]

```

The output of 

```

 Field Name
 [Value]
 

```

Will be

```

[
 {
   "Field Name" : [

      Value

   ]
 }
]

```

#### GeoJson Example

We have as input a **GeoJson** file, containing a Feature Collection and representing Bike Sharing stations. We want to map each Feature as an entity of the target Data Model **BikeHireDockingStation**.

For instance, for the feature:

```

{
   "type": "Feature", 
   "geometry": {

      "type": "Point",
      "coordinates": [
         9.189043,
         45.464725
      ]

   }, 
   "properties": {

      "ID": 1,
      "BIKE_SH": "001 Duomo 1",
      "INDIRIZZO": "P.za Duomo",
      "ANNO": 2008,
      "STALLI": 24,
      "LOCALIZ": "Carreggiata"

   }
}

```

The resulting **JSON Map**, according to the Target Data Model, will be:

```

{
   "name": "properties. BIKE_SH", 
   "location": "geometry", 
   "totalSlotNumber": "properties. STALLI", 
   "entitySourceId": "properties. BIKE_SH", 
   "address": {

      "streetAddress": "properties.INDIRIZZO"

   }
}

```

In this case, **nested source fields** can be accessed through the dot notation.
> **`NOTE`** the **DESTINATION** *`location`* field is treated in a special way: the whole **SOURCE** field value will be taken and put in the resulting *location* field.

The final resulting object will be:

```

{
   "id": "urn:ngsi-ld: BikeHireDockingStation:site:service:group:entityName", 
   "name": "001 Duomo 1", 
   "location": {

      "type": "Point",
      "coordinates": [
         9.189043,
         45.464725
      ]

   }, 
   "address": {

      "streetAddress": "P.za Duomo"

   }, 
   "totalSlotNumber": 24
}
```

The ID is be composed by:

* **`urn:ngsi-ld`**, statically added.
* **`entity-type`**, target Data Model, as specified in [**Input**](#conf-input) Configuration step .
* **`site`**, **`service`**, **`group`**, whose values was defined in [**ID Pattern**](#conf-id) Configuration step.
* **`entityName`**: as specified either in the **`entitySourceId`** field of JSON Map or automatically generated:
  - a **SOURCE** field, also with dot notation (`"properties.BIKE_SH"`): its value, spaces removed;
  - an array of **SOURCE** fields: their values joined by **`idSeparator`** (see [3.1](#conf-application));
  - only **`static:`** values, alone (`"static:station"`) or in an array (`["static:station"]`): a prefix completed with the row number, `station-1`, `station-2`...;
  - no `entitySourceId`, or a **SOURCE** field missing in the row: `<source name>-<time of the mapping>-<row>`, e.g. `bikes-20261217T103045123Z-1`. The source name is the name of the source saved in the database, or the file name of the source file, URL or Minio object without extension; inline data have no name, so the id is `<time of the mapping>-<row>`. The time is the same for every row of one mapping (compact UTC), so two mappings never get the same ids: mapping the same data again creates **new** entities in Orion instead of updating the existing ones. Map an **`entitySourceId`** to get stable ids.

> **`NOTE`** If config.NGSI_entity is set to false, the output ID will just be the value spcified in the map file of the key corresponding on the config.entitySourceId field with the row index concatenated (e.g. if the entitySourceId is "ID" and "ID" in the map file is set to "static:ID : ", the output ID field would be "ID :1" for the first row, "ID :2" for the second row...)

---------------

<a name="logging"/>

## 5. Logging

The tool will collect several types of logging messages.

* **Application Log**: in ```/logs``` folder, .out and .error daily files. Logs messages, according to the Log Level set in the [Application Configuration](#application-configuration) part.
* **Validation Report**: in ```/reports/validation``` folder, file with messages about mapped objects that passed or not the validation against target Data Model Schema.
* **Orion Report**: in ```/reports/orion/``` folder, file with messages about validated mapped objects that was written/not written in the Orion Context Broker, whose url was defined in the [Orion Writer Configuration](#orion-writer-configuration) part.

----------------

<a name="license"/>

## 6. License

Data Model Mapper © 2019 Engineering Ingegneria Informatica S.p. A.

The Data Model Mapper tool is licensed under Affero General Public License (GPL) version 3.
This program is free software: you can redistribute it and/or modify it under the terms of the GNU Affero General Public License as published by the Free Software Foundation, either version 3 of the License, or at your option) any later version.

This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License along with this program. If not, see http://www.gnu.org/licenses/.

Copyright (C) 2019 Engineering Ingegneria Informatica S.p. A.

