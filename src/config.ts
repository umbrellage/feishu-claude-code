import 'dotenv/config';
import { homedir } from 'os';
import { resolve } from 'path';

export const config = {
  feishu: {
    appId: process.env.FEISHU_APP_ID || '',
    appSecret: process.env.FEISHU_APP_SECRET || '',
  },
  claude: {
    cliPath: process.env.CLAUDE_CLI_PATH || 'claude',
    permissionMode: process.env.PERMISSION_MODE || 'bypassPermissions',
  },
  defaultModel: process.env.DEFAULT_MODEL || '',
  defaultCwd: process.env.DEFAULT_CWD || homedir(),
  logLevel: process.env.LOG_LEVEL || 'info',
};
