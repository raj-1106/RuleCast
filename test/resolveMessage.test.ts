import { test } from "node:test";
import assert from "node:assert/strict";
import { MAX_ATTEMPTS, mapResolveResponse } from "../lib/resolveMessage";
import { MAX_RESOLVE_ATTEMPTS } from "../lib/resolver";

test("200 RESOLVE yes/no with and without txSig", () => {
  assert.deepEqual(mapResolveResponse(200, { decision: { action: "RESOLVE", side: "yes" }, txSig: "abc" }), { kind: "resolved", side: "yes", txSig: "abc" });
  assert.deepEqual(mapResolveResponse(200, { decision: { action: "RESOLVE", side: "no" }, txSig: null }), { kind: "resolved", side: "no", txSig: null });
  assert.deepEqual(mapResolveResponse(200, { decision: { action: "RESOLVE", side: "yes" } }), { kind: "resolved", side: "yes", txSig: null });
});

test("200 HOLD carries the reason", () => {
  assert.deepEqual(mapResolveResponse(200, { decision: { action: "HOLD", reason: "unclear" }, txSig: null }), { kind: "held", reason: "unclear" });
});

test("200 with a malformed decision is an error", () => {
  assert.equal(mapResolveResponse(200, { decision: { action: "RESOLVE", side: "maybe" } }).kind, "error");
  assert.equal(mapResolveResponse(200, undefined).kind, "error");
});

test("401 and 503 map to dedicated states", () => {
  assert.deepEqual(mapResolveResponse(401, { error: "admin only" }), { kind: "badToken" });
  assert.deepEqual(mapResolveResponse(503, { error: "admin token not configured" }), { kind: "notConfigured" });
});

test("400 and 404 show the server error, no attempt warning", () => {
  assert.deepEqual(mapResolveResponse(400, { error: "bad id" }), { kind: "error", message: "bad id", mayHaveUsedAttempt: false });
  assert.deepEqual(mapResolveResponse(404, { error: "market not found" }), { kind: "error", message: "market not found", mayHaveUsedAttempt: false });
});

test("5xx and 409 'already in progress' flag a possibly used attempt; other 409s do not", () => {
  assert.deepEqual(mapResolveResponse(502, { error: "send failed" }), { kind: "error", message: "send failed", mayHaveUsedAttempt: true });
  assert.deepEqual(mapResolveResponse(504, { error: "gateway timeout" }), { kind: "error", message: "gateway timeout", mayHaveUsedAttempt: true });
  assert.deepEqual(mapResolveResponse(409, { error: "resolve already in progress" }), { kind: "error", message: "resolve already in progress", mayHaveUsedAttempt: true });
  assert.deepEqual(mapResolveResponse(409, { error: "market 1 is resolved" }), { kind: "error", message: "market 1 is resolved", mayHaveUsedAttempt: false });
});

test("server error shorter than 3 chars falls back to the status", () => {
  assert.deepEqual(mapResolveResponse(502, { error: "[" }), { kind: "error", message: "Request failed (502)", mayHaveUsedAttempt: true });
});

test("409 'used all' (real resolver message) is the exhausted state", () => {
  assert.deepEqual(mapResolveResponse(409, { error: `market 1 has used all ${MAX_RESOLVE_ATTEMPTS} resolve attempts` }), { kind: "exhausted" });
});

test("unknown status and missing/unparseable body fall back", () => {
  assert.deepEqual(mapResolveResponse(418, { error: "teapot" }), { kind: "error", message: "teapot", mayHaveUsedAttempt: false });
  assert.deepEqual(mapResolveResponse(500, undefined), { kind: "error", message: "Request failed (500)", mayHaveUsedAttempt: true });
  assert.deepEqual(mapResolveResponse(404, "<html>"), { kind: "error", message: "Request failed (404)", mayHaveUsedAttempt: false });
  assert.deepEqual(mapResolveResponse(502, { error: 5 }), { kind: "error", message: "Request failed (502)", mayHaveUsedAttempt: true });
});

test("MAX_ATTEMPTS matches the resolver", () => assert.equal(MAX_ATTEMPTS, MAX_RESOLVE_ATTEMPTS));
