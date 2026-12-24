const test = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const sharp = require("sharp");
const routes = require("../server/routes/compression");

test("independent uploads preserve small originals and respect conversions", async t => {
  const server = express().use("/api", routes).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await require("node:events").once(server, "listening");
  const url = `http://127.0.0.1:${server.address().port}/api/compress-image`;
  const image = await sharp({
    create: { width: 32, height: 16, channels: 3, background: "blue" },
  }).png().toBuffer();
  const send = async (settings = {}) => {
    const body = new FormData();
    body.append("images", new Blob([image], { type: "image/png" }), "same.png");
    for (const [key, value] of Object.entries(settings)) body.append(key, value);
    const response = await fetch(url, { method: "POST", body });
    assert.equal(response.status, 200);
    return Buffer.from(await response.arrayBuffer());
  };
  const [original, converted] = await Promise.all([
    send(), send({ outputFormat: "webp", resizeWidth: "12" }),
  ]);
  assert.deepEqual(original, image);
  const metadata = await sharp(converted).metadata();
  assert.equal(metadata.format, "webp");
  assert.equal(metadata.width, 12);
  assert.equal((await fetch(url, { method: "POST" })).status, 400);
});
