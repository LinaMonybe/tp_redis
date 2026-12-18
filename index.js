import express from "express";
import { MongoClient } from "mongodb";
import { createClient } from "redis";

const app = express();
const PORT = process.env.PORT || 3000;

const mongo = new MongoClient(process.env.MONGO_URL || "mongodb://localhost:27017");
const redis = createClient({ url: process.env.REDIS_URL || "redis://localhost:6379" });
await mongo.connect();
await redis.connect();
const products = mongo.db("shop").collection("products");

// Seed : insère uniquement les produits absents (clé = id)
app.get("/seed/products", async (req, res) => {
  const r = await fetch("https://dummyjson.com/products?limit=0");
  const { products: list } = await r.json();
  const result = await products.bulkWrite(
    list.map((p) => ({
      updateOne: { filter: { id: p.id }, update: { $setOnInsert: p }, upsert: true },
    }))
  );
  // invalider le cache après modification de la base
  const keys = await redis.keys("/products*");
  if (keys.length) await redis.del(keys);
  res.json({ inserted: result.upsertedCount, total: list.length });
});

// Cache Redis basé sur l'URL
app.get("/products", async (req, res) => {
  const start = performance.now();
  const key = req.originalUrl;
  const send = (data, cache) =>
    res.json({ ...data, cache, duration: `${(performance.now() - start).toFixed(2)} ms` });

  const cached = await redis.get(key);
  if (cached) return send(JSON.parse(cached), "HIT");

  const limit = Math.max(parseInt(req.query.limit) || 10, 0);
  const skip = Math.max(parseInt(req.query.skip) || 0, 0);
  const data = {
    products: await products
      .find({}, { projection: { _id: 0 } })
      .sort({ id: 1 })
      .skip(skip)
      .limit(limit)
      .toArray(),
    total: await products.countDocuments(),
    skip,
    limit,
  };
  await redis.set(key, JSON.stringify(data), { EX: 60 });
  send(data, "MISS");
});

app.listen(PORT, () => console.log(`http://localhost:${PORT}`));