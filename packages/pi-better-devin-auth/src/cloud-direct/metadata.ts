/**
 * `exa.codeium_common_pb.Metadata` protobuf builder.
 */

import * as crypto from 'node:crypto';
import { encodeMessage, encodeString, encodeTimestampBody, encodeVarintField } from './wire.js';

/**
 * Devin CLI version sent in `Metadata.extension_version` / `ide_version`.
 * Cognition gates Devin-Local-only models (e.g. `gpt-6-2-astra-*`, `gpt-6-2-sol-*`)
 * on a Devin CLI client identity (`ide_name: "devin-cli"`, `ide_type: "chisel"`),
 * and rejects unknown version strings with `failed_precondition`.
 */
export const DEVIN_CLI_VERSION = '3000.16.16';
export const DEVIN_CLI_IDE_NAME = 'devin-cli';
export const DEVIN_CLI_EXTENSION_NAME = 'chisel';
export const DEVIN_CLI_IDE_TYPE = 'chisel';

export interface MetadataInput {
  apiKey: string;
  userJwt?: string;
  /** Stable per conversation; a random one is used when omitted. */
  sessionId?: string;
}

function osName(): string {
  return process.platform === 'win32' ? 'windows' : process.platform;
}

export function buildMetadata(input: MetadataInput): Buffer {
  const parts: Buffer[] = [
    encodeString(1, DEVIN_CLI_IDE_NAME), // ide_name
    encodeString(2, DEVIN_CLI_VERSION), // extension_version
    encodeString(3, input.apiKey), // api_key
    encodeString(4, 'en'), // locale
    encodeString(5, osName()), // os
    encodeString(7, DEVIN_CLI_VERSION), // ide_version
    encodeVarintField(9, BigInt(Date.now())), // request_id
    encodeString(10, input.sessionId ?? crypto.randomUUID()), // session_id
    encodeString(12, DEVIN_CLI_EXTENSION_NAME), // extension_name
    encodeMessage(16, encodeTimestampBody()), // ls_timestamp
    encodeString(25, crypto.randomUUID()), // trigger_id
    encodeString(26, 'Unset'), // plan_name
    encodeString(28, DEVIN_CLI_IDE_TYPE), // ide_type
  ];
  if (input.userJwt) parts.push(encodeString(21, input.userJwt));
  return Buffer.concat(parts);
}
