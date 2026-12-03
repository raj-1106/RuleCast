import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SOURCE_HOSTS, allowedSourceHosts, isAllowedSourceHost } from "../lib/sources";

test("defaults when env unset or blank", () => {
  assert.deepEqual(allowedSourceHosts(undefined), [...DEFAULT_SOURCE_HOSTS]);
  assert.deepEqual(allowedSourceHosts("  "), [...DEFAULT_SOURCE_HOSTS]);
  assert.ok(DEFAULT_SOURCE_HOSTS.includes("hermes.pyth.network"));
});

test("env list is trimmed, lowercased, empties dropped", () => {
  assert.deepEqual(allowedSourceHosts(" Example.COM, ,foo.org,"), ["example.com", "foo.org"]);
});

test("exact host and subdomains allowed", () => {
  assert.equal(isAllowedSourceHost("https://github.com/a/b"), true);
  assert.equal(isAllowedSourceHost("https://GitHub.com./a"), true);
  assert.equal(isAllowedSourceHost("https://gist.github.com/x", "github.com"), true);
});

test("no substring or suffix tricks", () => {
  assert.equal(isAllowedSourceHost("https://evilgithub.com/"), false);
  assert.equal(isAllowedSourceHost("https://github.com.evil.com/"), false);
  assert.equal(isAllowedSourceHost("https://evil.com/github.com"), false);
  assert.equal(isAllowedSourceHost("https://evil.com/?h=github.com"), false);
  assert.equal(isAllowedSourceHost("https://x.com/status/1"), false);
});

test("parse error is false; explicit env overrides defaults", () => {
  assert.equal(isAllowedSourceHost("not a url"), false);
  assert.equal(isAllowedSourceHost("https://example.com/", "example.com"), true);
  assert.equal(isAllowedSourceHost("https://github.com/", "example.com"), false);
});
