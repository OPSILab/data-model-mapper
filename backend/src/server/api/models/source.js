const mongoose = require("mongoose");

const source = mongoose.Schema({
  name: String,
  //id: String,
  mapRef: {},
  source: {},// | [] | String | Number,
  path: String,
  sourceCSV: String,
  bucket: String,
  from: String,
  user: String,
  isAlsoReferencedBy : Array,
  sharedWithUsers: Boolean, // shared by its user with the other users (read only for them)
  timestamp : Number
}, { versionKey: false });

module.exports = mongoose.model("source", source);