import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';

// A double-clicked dashboard doesn't always have these folders on its PATH.
const places = () => [path.join(homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', ...(process.env.PATH || '').split(':')].filter(Boolean);
export const PLACES = places();
export const program = name => places().map(d => path.join(d, name)).find(existsSync);

export async function codexArgs(dir, settings = {}, output = []) {
  // Only inherit the owner's model preferences. Tools must be explicitly provided.
  const own = await readFile(path.join(homedir(), '.codex/config.toml'), 'utf8').catch(() => ''), top = own.split(/^\s*\[/m)[0], pick = k => top.match(new RegExp(`^${k}\\s*=\\s*"([\\w.:/-]+)"`, 'm'))?.[1];
  const set = { model: pick('model'), model_reasoning_effort: pick('model_reasoning_effort'), approval_policy: 'never', web_search: 'disabled', ...settings };
  return ['exec', '--json', '--ephemeral', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-s', 'read-only', '-C', dir, ...['shell_tool', 'unified_exec', 'view_image', 'apps', 'plugins', 'remote_plugin', 'tool_suggest', 'multi_agent', 'image_generation', 'computer_use', 'browser_use', 'browser_use_external', 'in_app_browser', 'memories', 'hooks', 'goals'].flatMap(f => ['--disable', f]), ...Object.entries(set).filter(([, v]) => v !== undefined).flatMap(([k, v]) => ['-c', `${k}=${JSON.stringify(v)}`]), ...output, '-'];
}
