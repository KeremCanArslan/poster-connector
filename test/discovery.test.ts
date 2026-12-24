import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";
import { ORIGIN } from "./helpers";

const RESOURCE_METADATA = `${ORIGIN}/.well-known/oauth-protected-resource/mcp`;

it("answers /mcp without a token with a challenge that leads to the metadata", async () => {
  const response = await exports.default.fetch(`${ORIGIN}/mcp`, { method: "POST" });
  expect(response.status).toBe(401);
  const challenge = response.headers.get("WWW-Authenticate");
  expect(challenge).toMatch(/^Bearer /);
  expect(challenge).toContain(`resource_metadata="${RESOURCE_METADATA}"`);
  expect(challenge).toContain('scope="posters:read posters:write"');
});

it("describes the protected resource", async () => {
  const response = await exports.default.fetch(RESOURCE_METADATA);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    resource: `${ORIGIN}/mcp`,
    authorization_servers: [ORIGIN],
    scopes_supported: ["posters:read", "posters:write"],
    bearer_methods_supported: ["header"],
  });
});

it("describes the authorization server", async () => {
  const response = await exports.default.fetch(`${ORIGIN}/.well-known/oauth-authorization-server`);
  expect(response.status).toBe(200);
  const metadata = await response.json<Record<string, unknown>>();
  expect(metadata).toMatchObject({
    issuer: ORIGIN,
    authorization_endpoint: `${ORIGIN}/authorize`,
    token_endpoint: `${ORIGIN}/token`,
    registration_endpoint: `${ORIGIN}/register`,
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    scopes_supported: ["posters:read", "posters:write", "offline_access"],
  });
  expect(metadata.token_endpoint_auth_methods_supported).toContain("none");
  expect(metadata.grant_types_supported).toEqual(expect.arrayContaining(["authorization_code", "refresh_token"]));
});
