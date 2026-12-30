import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const guide = readFileSync(
  new URL("../Pepper-User-Guide.md", import.meta.url),
  "utf8",
).replaceAll("\r", "");

test("Help articles have unique, stable destinations", () => {
  const topics = guide.split(/^## /m).slice(1);
  const ids = topics.map(
    (article) => article.split("\n")[1].match(/^<!-- ([a-z]+) -->$/)?.[1],
  );
  assert.ok(ids.every(Boolean));
  assert.equal(new Set(ids).size, topics.length);
  for (const key of [
    "overview",
    "production",
    "projects",
    "client",
    "files",
    "import",
    "organise",
    "review",
    "frameio",
    "publish",
    "thumbnail",
    "generator",
    "drive",
    "faq",
    "status",
  ])
    assert.ok(ids.includes(key));
});

test("New client and Delivery have their own current examples", () => {
  const article = key => guide.split(`<!-- ${key} -->`)[1].split(/^## /m)[0];
  assert.match(article("client"), /docs\/screenshots\/client\.jpg/);
  for (const field of ["Video type", "Booking", "Paid", "Sponsored"])
    assert.ok(article("client").includes(field));
  assert.match(article("production"), /docs\/screenshots\/board\.jpg/);
  assert.match(article("thumbnail"), /docs\/screenshots\/delivery-copy\.jpg/);
  assert.doesNotMatch(article("thumbnail"), /Link Folder/);
  assert.match(article("generator"), /Link Folder/);
});

test("Frequently Asked Questions contains grouped, expandable answers", () => {
  const faq = guide.split("<!-- faq -->")[1].split(/^## /m)[0];
  const questions = faq
    .split(/\n\n+/)
    .filter((block) => block.startsWith("### ") && block.includes("?"));
  assert.ok(questions.length >= 30);
  for (const block of questions) assert.match(block, /^### [^\n]+\?\n\S.+/);
});

test("The status guide illustrates both stages of export and delivery problems", () => {
  const status = guide.split("<!-- status -->")[1].split(/^## /m)[0];
  for (const name of [
    "active-status",
    "clean-export",
    "approval-export",
    "uploading",
    "publishing",
    "outdated",
    "unverified",
    "publish-failed",
  ]) {
    assert.ok(status.includes("docs/screenshots/" + name + ".jpg"), name);
  }
});

test("Each Help illustration exists and its callouts fit inside the image", () => {
  const paths = new Set();
  for (const line of guide
    .split("\n")
    .filter((line) => line.startsWith("!["))) {
    const match = line.match(
      /^!\[.+?\]\((docs\/(?:screenshots\/[^ ]+\.jpg|[^ ]+\.svg))(?: "([^"]+)")?\)$/,
    );
    assert.ok(match, line);
    const [, path, coordinates] = match;
    assert.ok(
      readFileSync(new URL("../" + path, import.meta.url)).length > 0,
      path,
    );
    paths.add(path);
    for (const pair of coordinates?.split(" ") ?? []) {
      const points = pair.split(",").map(Number);
      assert.equal(points.length, 2);
      assert.ok(
        points.every((value) => value > 0 && value < 100),
        pair,
      );
    }
  }
  for (const file of readdirSync(
    new URL("../docs/screenshots/", import.meta.url),
  )) {
    if (file.endsWith(".jpg"))
      assert.ok(paths.has("docs/screenshots/" + file), file);
  }
  for (const file of [
    "production-flow.svg",
    "pepper-flow.svg",
    "screenshots/link-ready.jpg",
    "screenshots/copied.jpg",
  ])
    assert.ok(paths.has("docs/" + file));
});
