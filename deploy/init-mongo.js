// Executed once by the MongoDB image, only for an empty volume.
db.getSiblingDB("lenlu_bm").createUser({
  user: "lenlu",
  pwd: process.env.MONGO_PASSWORD,
  roles: [{ role: "readWrite", db: "lenlu_bm" }],
});
