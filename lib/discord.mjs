import { DiscordClient, permitsContent } from '../adapters/discord/client.mjs';
import { runProject } from './cerune.mjs';

const evaluate = input => runProject('discord', [], input);

export class Discord extends DiscordClient {
  constructor({ fetch } = {}) {
    super({ fetch, evaluate });
  }
}

export function checkContent(content, roleDigits = 0) {
  return permitsContent(evaluate, content, roleDigits);
}
