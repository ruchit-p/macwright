# MacWright OmniParser Helper

This directory contains the optional local OmniParser HTTP server used by MacWright's `screen_parse` tool.

OmniParser is not required for core MacWright tools. Install and start it only when you want visual UI element detection from screenshots.

```bash
npm run omniparser:setup
npm run omniparser:start
```

The server listens on `http://127.0.0.1:8650`. MacWright checks `/health` during `./setup.sh --doctor` and treats OmniParser as optional.

The setup downloads model weights into `omniparser/weights/`, which is intentionally ignored by git.
