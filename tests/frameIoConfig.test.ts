import { test } from "node:test";
import assert from "node:assert/strict";
import { frameIoConfigured, frameIoCredentialsConfigured } from "../src/frameIoConfig.ts";

const workplace = {
  clientId: "adobe-client",
  scopes: "openid,AdobeID,frame.s2s.all",
  accountId: "e44a308c-5a20-4f8b-ba14-f56d0fb8c50c",
  projectId: "workplace-project",
};

test("an unconfigured install has no Frame.io credentials or destination", () => {
  assert.equal(frameIoCredentialsConfigured(undefined), false);
  assert.equal(frameIoConfigured(undefined), false);
  assert.equal(frameIoConfigured({ clientId: "", scopes: "", accountId: "", projectId: "" }), false);
  assert.equal(frameIoConfigured({ clientId: "  ", scopes: "  ", accountId: "  ", projectId: "  " }), false);
});

test("credentials alone do not enable Frame.io delivery", () => {
  assert.equal(frameIoCredentialsConfigured({ clientId: "adobe-client", scopes: "openid" }), true);
  assert.equal(frameIoConfigured({
    clientId: "adobe-client",
    scopes: "openid",
    accountId: "",
    projectId: "",
  }), false);
});

test("any saved account and project enable Frame.io, including the existing workplace account", () => {
  assert.equal(frameIoConfigured(workplace), true);
  assert.equal(frameIoConfigured({
    ...workplace,
    accountId: "another-account",
    projectId: "another-project",
  }), true);
});

test("a saved workplace destination still needs credentials", () => {
  assert.equal(frameIoConfigured({
    ...workplace,
    clientId: "",
    scopes: "",
  }), false);
  assert.equal(frameIoConfigured({
    ...workplace,
    projectId: "",
  }), false);
});
