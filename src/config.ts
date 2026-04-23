import 'dotenv/config';

export const config = {
  feishu: {
    appId: process.env.FEISHU_APP_ID || '',
    appSecret: process.env.FEISHU_APP_SECRET || '',
  },
  claude: {
    cliPath: process.env.CLAUDE_CLI_PATH || 'claude',
    skipPermissions: process.env.CLAUDE_SKIP_PERMISSIONS === 'true',
  },
  logLevel: process.env.LOG_LEVEL || 'info',
};
