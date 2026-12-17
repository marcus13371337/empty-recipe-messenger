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
      version: "0.3.0",
      args: [],
      signIn: {
        url: "https://www.facebook.com/",
        cookies: ["c_user", "xs", "datr"],
      },
      platforms: {
        "darwin-arm64": {
          url: "https://github.com/marcus13371337/messenger-helper/releases/download/v0.3.0/messenger-helper-darwin-arm64",
          sha256: "0d98f77f5617a6d78d3398d91d3d1dd55e0f9b3fce26b5a7da96e76ac535c9d7",
        },
        "darwin-x64": {
          url: "https://github.com/marcus13371337/messenger-helper/releases/download/v0.3.0/messenger-helper-darwin-x64",
          sha256: "9b015ce8f99b2ff47dec787dfc205305d5b4e5e2b339c2c8cf2b7f2dc76d6ead",
        },
      },
    },
  },
});
