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
      version: "0.2.1",
      args: [],
      signIn: {
        url: "https://www.facebook.com/",
        cookies: ["c_user", "xs", "datr"],
      },
      platforms: {
        "darwin-arm64": {
          url: "https://github.com/marcus13371337/messenger-helper/releases/download/v0.2.1/messenger-helper-darwin-arm64",
          sha256: "5e8aec7e10b9d17a9a9448dc8a35f4002875fcb6ecaa72b389df4f7cd0e527e4",
        },
        "darwin-x64": {
          url: "https://github.com/marcus13371337/messenger-helper/releases/download/v0.2.1/messenger-helper-darwin-x64",
          sha256: "113642d72677d3e0af455d79d682e77f7252cc10c281dc310db76975b1df3959",
        },
      },
    },
  },
});
