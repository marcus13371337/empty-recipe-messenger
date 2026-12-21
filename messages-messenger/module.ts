import { defineModule } from "@empty/module-sdk";

export default defineModule({
  name: "Messenger",
  description:
    "Brings the person's Facebook Messenger chats into the messages module and sends through it.",
  settings: {
    kept_days: {
      type: "integer",
      default: 30,
      min: 1,
      max: 3650,
    },
    chats: {
      type: "integer",
      default: 100,
      min: 1,
      max: 2000,
    },
  },
  connectors: [{ transport: "stdio" as const }],
  helperPrograms: {
    messenger: {
      title: "Messenger helper",
      for: "Keeps your Messenger account connected, so your chats come into Messages and your replies go out.",
      version: "0.3.1",
      args: [],
      signIn: {
        url: "https://www.facebook.com/",
        cookies: ["c_user", "xs", "datr"],
      },
      platforms: {
        "darwin-arm64": {
          url: "https://github.com/marcus13371337/messenger-helper/releases/download/v0.3.1/messenger-helper-darwin-arm64",
          sha256: "281e3d302b828437cb284420b71e646b1f197df5cb28502e9677c98a9f67ed83",
        },
        "darwin-x64": {
          url: "https://github.com/marcus13371337/messenger-helper/releases/download/v0.3.1/messenger-helper-darwin-x64",
          sha256: "55f4cb504d46aa4c7cfee647bfcc1171409d6fd573944fb4f70a7ff764024402",
        },
      },
    },
  },
});
