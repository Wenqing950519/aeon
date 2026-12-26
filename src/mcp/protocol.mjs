// The wire rules of MCP over HTTP, for both protocol generations on one endpoint.
//   modern  2026-07-28: every request carries its version and client details in params._meta, and
//           repeats version, method and tool name in headers that must agree with the body.
//   legacy  2025-11-25 and 2025-06-18: an initialize handshake first, then plain requests.
// No session exists in either case. Rules: modelcontextprotocol.io/specification/2026-07-28
import { isObject } from '../core/input.mjs';

const MODERN = '2026-07-28';
const LEGACY = ['2025-11-25', '2025-06-18'];
const SUPPORTED_VERSIONS = [MODERN, ...LEGACY];

const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion';
const CLIENT_KEY = 'io.modelcontextprotocol/clientInfo';
const CAPABILITIES_KEY = 'io.modelcontextprotocol/clientCapabilities';
const SERVER_KEY = 'io.modelcontextprotocol/serverInfo';

const SERVER_INFO = { name: 'aeon', title: 'AEON', version: '1.0.0' };

export const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;
const HEADER_MISMATCH = -32020;
const UNSUPPORTED_VERSION = -32022;

// A failure of the request itself. Failures inside a tool are answered as tool results instead.
export class ProtocolError extends Error {
  constructor(code, message, { status = 200, data, cause } = {}) {
    super(message, { cause });
    this.code = code;
    this.status = status;
    this.data = data;
  }
}

const badRequest = (code, message, extra) => new ProtocolError(code, message, { status: 400, ...extra });
const mismatch = (message, extra) => badRequest(HEADER_MISMATCH, `Header mismatch: ${message}`, extra);

// Header values outside plain ASCII arrive as =?base64?...?=
function decodeHeader(name, value) {
  const encoded = /^=\?base64\?(.*)\?=$/.exec(value)?.[1];
  if (encoded === undefined) return value;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0)));
  } catch (cause) {
    throw mismatch(`${name} is not valid Base64.`, { cause });
  }
}

function requireHeader(headers, name, expected) {
  const sent = headers.get(name);
  if (sent === null) throw mismatch(`the ${name} header is missing.`);
  if (decodeHeader(name, sent) !== expected) throw mismatch(`${name} header value '${sent}' does not match body value '${expected}'.`);
}

// Legacy unless the request says otherwise: older clients may send no version at all.
function isLegacy(method, meta, header) {
  const declared = meta[VERSION_KEY];
  if (declared !== undefined) return LEGACY.includes(header) && declared === header;
  if (method === 'initialize' || LEGACY.includes(header)) return true;
  return header === null && method !== 'server/discover';
}

function checkModern({ method, params }, meta, headers) {
  const header = headers.get('mcp-protocol-version');
  const declared = meta[VERSION_KEY];
  if (header === null) throw mismatch('the MCP-Protocol-Version header is missing.');
  if (declared !== undefined && declared !== header) throw mismatch(`MCP-Protocol-Version header value '${header}' does not match body value '${declared}'.`);
  if (header !== MODERN) throw badRequest(UNSUPPORTED_VERSION, 'Unsupported protocol version', { data: { supported: SUPPORTED_VERSIONS, requested: header } });
  if (declared === undefined) throw badRequest(INVALID_PARAMS, `params._meta must include "${VERSION_KEY}".`);
  if (!isObject(meta[CAPABILITIES_KEY])) throw badRequest(INVALID_PARAMS, `params._meta must include "${CAPABILITIES_KEY}" (an empty object is fine).`);
  requireHeader(headers, 'Mcp-Method', method);
  if (method !== 'tools/call') return;
  if (typeof params.name !== 'string') throw badRequest(INVALID_PARAMS, 'params.name must be the name of a tool.');
  requireHeader(headers, 'Mcp-Name', params.name);
}

const isId = (id) => typeof id === 'string' || Number.isInteger(id);

// The id to repeat in an error, when the message carried a usable one.
export const idOf = ({ id }) => (isId(id) ? id : undefined);

// Reads one JSON-RPC message. `clientInfo` is whatever the program on the other side calls itself.
export function readMessage(headers, body) {
  const { id, method, params = {} } = body;
  if (body.jsonrpc !== '2.0' || typeof method !== 'string' || (id !== undefined && !isId(id))) {
    throw badRequest(INVALID_REQUEST, 'Send one JSON-RPC 2.0 request with a method and a string or integer id.');
  }
  if (!isObject(params)) throw badRequest(INVALID_PARAMS, 'params must be an object.');
  const meta = isObject(params._meta) ? params._meta : {};
  const legacy = isLegacy(method, meta, headers.get('mcp-protocol-version'));
  const notification = id === undefined;
  if (!legacy && !notification) checkModern({ method, params }, meta, headers);
  return { id, method, params, legacy, notification, clientInfo: meta[CLIENT_KEY] ?? params.clientInfo };
}

export const initializeResult = (wanted, instructions) => ({
  protocolVersion: LEGACY.includes(wanted) ? wanted : LEGACY[0],
  capabilities: { tools: {} },
  serverInfo: SERVER_INFO,
  instructions,
});

export const discoverResult = (instructions) => ({ supportedVersions: SUPPORTED_VERSIONS, capabilities: { tools: {} }, instructions });

// The fields that only the modern generation defines.
export const modernResult = (result) => ({ resultType: 'complete', ...result, _meta: { [SERVER_KEY]: SERVER_INFO } });
