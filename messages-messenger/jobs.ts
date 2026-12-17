import {
  addDays,
  type ConnectorAccount,
  type FieldsOf,
  type JobContext,
  type JsonValue,
  type ListedConnector,
  job,
  type Reading,
  type Row,
  sourceJobs,
  thrownMessage,
} from "@empty/module-sdk";
import { accounts } from "./accounts";
import { listOf, numberOf, objectOf, textOf } from "./json";
import { keptListing, keptMessage, type Listed, type Message } from "./messenger";
import messenger from "./module";

const OVERLAP_MS = 5 * 60_000;

const NAMED_TAPBACKS = new Map([
  ["love", "❤️"],
  ["like", "👍"],
  ["dislike", "👎"],
  ["laugh", "😂"],
  ["emphasize", "‼️"],
  ["question", "❓"],
]);

const emojiOf = (kind: string) => NAMED_TAPBACKS.get(kind) ?? kind;

function unique<T extends { id: string }>(values: T[]): T[] {
  return [...new Map(values.map((value) => [value.id, value])).values()];
}

const messagesIn = (value: JsonValue | undefined) =>
  listOf(value).flatMap((entry) => keptMessage(entry) ?? []);

const listingsIn = (value: JsonValue | undefined) =>
  listOf(value).flatMap((entry) => keptListing(entry) ?? []);

async function freshMessages(
  context: JobContext,
  connector: ListedConnector,
  listed: Listed[],
  readFrom: (conversation: string) => number,
) {
  const found: Message[] = [];
  for (const { conversation, encrypted, last_activity_at } of listed) {
    const after = readFrom(conversation.id);
    if (encrypted || !(Date.parse(last_activity_at) > after)) continue;
    const answer = objectOf(
      await context.connectors.call(connector, "since", {
        conversation: conversation.id,
        after: new Date(after).toISOString(),
      }),
    );
    found.push(...messagesIn(answer.messages));
  }
  return found;
}

async function readsFrom(context: JobContext, account: string, since: number) {
  const [kept] = await context
    .collection("messages/accounts")
    .query({ where: { source: context.module, source_id: account } });
  if (!kept?.synced_at) return () => since;
  const syncedAt = Date.parse(kept.synced_at) - OVERLAP_MS;
  const keptFrom = kept.newest ? Date.parse(kept.newest) : since;
  if (since < keptFrom) return () => since;
  const keptChats = new Set(
    (await context.collection("messages/conversations").query({ where: { account: kept.id } })).map(
      ({ source_id }) => source_id,
    ),
  );
  return (conversation: string) => (keptChats.has(conversation) ? syncedAt : since);
}

type MessengerAccount = ConnectorAccount<ListedConnector>;
type KeptMessage = Row<FieldsOf<"messages/messages">>;

async function read(
  context: JobContext,
  { id, title, connector }: MessengerAccount,
  { resync }: Pick<Reading, "resync">,
) {
  const source = context.module;
  const account = { id, title };
  const keptDays = await context.setting("messages-messenger/kept_days");
  const chats = await context.setting("messages-messenger/chats");
  const since = addDays(new Date(), -keptDays);
  const readFrom = resync
    ? () => since.getTime()
    : await readsFrom(context, account.id, since.getTime());
  const listed = listingsIn(
    objectOf(await context.connectors.call(connector, "conversations", { limit: chats }))
      .conversations,
  );
  const waiting = objectOf(await context.connectors.call(connector, "take_events", {}));
  const messages = unique([
    ...(await freshMessages(context, connector, listed, readFrom)),
    ...messagesIn(waiting.messages),
  ]).filter(({ sent_at }) => Date.parse(sent_at) >= since.getTime());
  const oldestFirst = [...messages].sort((a, b) => Date.parse(a.sent_at) - Date.parse(b.sent_at));
  const newest = new Map(oldestFirst.map((message) => [message.conversation, message]));
  const conversations = unique(
    [...listed, ...listingsIn(waiting.conversations)].map(({ conversation }) => conversation),
  ).map((conversation) => {
    const last = newest.get(conversation.id);
    return last ? { ...conversation, last_message: last } : conversation;
  });
  const synced = await context.action("messages/sync", {
    source,
    account,
    since: since.toISOString(),
    conversations,
    messages,
    changed: messagesIn(waiting.changed),
    newest: since.toISOString(),
  });
  await context.connectors.call(connector, "drop_events", { upTo: numberOf(waiting.upTo) ?? 0 });
  return synced;
}

const syncAccount = (context: JobContext, account: MessengerAccount) =>
  context.sources.syncing(
    "messages",
    { id: account.id, title: account.title, connectors: [...account.connectors] },
    () => read(context, account, { resync: false }),
  );

async function carryReaction(
  context: JobContext,
  { connector }: MessengerAccount,
  row: KeptMessage,
) {
  const conversation = row.conversation
    ? await context.collection("messages/conversations").get(row.conversation)
    : null;
  if (!conversation?.source_id || !row.source_id) {
    throw context.sources.rejection("cannot_do_here");
  }
  const reactions = listOf(row.reactions).map(objectOf);
  const added = reactions.find(({ from_me, waiting }) => from_me === true && waiting === "add");
  const emoji = emojiOf(textOf(added?.kind) ?? "");
  await context.connectors.call(connector, "react", {
    conversation: conversation.source_id,
    message: row.source_id,
    emoji,
  });
  const others = reactions.flatMap(({ from, from_me, kind }) => {
    const handle = textOf(objectOf(from).handle);
    const given = textOf(kind);
    if (from_me === true || handle === null || given === null) return [];
    const name = textOf(objectOf(from).source_name);
    return [{ from: { handle, kind: "id" as const, name }, from_me: false, kind: given }];
  });
  const mine = emoji ? [{ from: null, from_me: true, kind: emoji }] : [];
  return { reactions: [...others, ...mine] };
}

export const { sync, resync } = sourceJobs(messenger, {
  accounts,
  every: "5m",
  timeout: "5m",
  syncsOn: ["messages-messenger/kept_days", "messages-messenger/chats"],
  hubs: {
    messages: {
      pull: read,
      push: {
        collection: "messages/messages",
        options: (context, account) => ({
          send: (row) => carryReaction(context, account, row),
          exists: async () => true,
        }),
      },
    },
  },
});

export const send = job(
  { timeout: "5m", every: "1m", catchUp: true, when: [{ collection: "messages/messages" }] },
  async (context: JobContext) => {
    const reported = await accounts(context);
    const sent = await context.sources.drain("messages/messages", async (due) => {
      const account = reported.find(({ id }) => id === due.account);
      if (!account) throw context.sources.rejection("account_gone");
      if (!due.conversation) throw context.sources.rejection("cannot_do_here");
      await context.connectors.call(account.connector, "send", {
        conversation: due.conversation,
        ...(due.text !== null && { text: due.text }),
        ...(due.files.length > 0 && { files: due.files }),
      });
      await syncAccount(context, account).catch((unsynced: unknown) =>
        console.warn(`Sent, but the chat did not sync after it: ${thrownMessage(unsynced)}`),
      );
      return null;
    });
    return { sent };
  },
);
