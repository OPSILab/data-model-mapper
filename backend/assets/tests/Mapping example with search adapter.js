const config = require("../../config")
// institution and name: outputId of the map, joined with idSeparator
const OUTPUT_ID_PARTS = ["University", "UNIPA"]

module.exports = {
    // the map "search" (adapterID) registered if missing: it used to be expected in the database
    pre: async () => {
        const seeds = require("../testSeeds")
        await seeds.ensureMap(seeds.searchAdapterMap("search"))
        // outputId joins institution and name with the idSeparator of the server, not necessarily the local one
        const separator = await seeds.serverIdSeparator()
        if (separator !== undefined)
            module.exports.response[0].outputId = OUTPUT_ID_PARTS.join(separator)
    },
    body: {
        "sourceDataType": ".json",
        "sourceData": [{
            "institution": "University",
            "name": "UNIPA",
            "degree": "master",
            "semester": "1",
            "applicationPeriodFrom": "01/10/2022",
            "applicationPeriodTo": "01/03/2023"
        }],
        "adapterID": "search"
    },
    response: [
        {
            "outputId": OUTPUT_ID_PARTS.join(config.idSeparator ?? ""), // the pre refines it with the separator of the server
            "title": "Search output",
            "type": "string",
            "language": "English",
            "description": "Search output element",
            "content": "VW5pdmVyc2l0eS1VTklQQS1tYXN0ZXItMS0wMS8xMC8yMDIyLTAxLzAzLzIwMjM=",//University-UNIPA-master-1-01/10/2022-01/03/2023
            "contentType": "text/plain"
        },
        {
            "MAPPING_REPORT": {
                "Processed_objects": 1,
                "Mapped_and_Validated_Objects": "1-1",
                "Mapped_and_NOT_Validated_Objects": "0-1"
            },
            "ORION_REPORT": "Orion writer not enabled"
        }
    ]
}